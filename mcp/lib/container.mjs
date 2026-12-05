/**
 * Native StykAnimate containers (`.styk`, `.stkz`, `.stmv`), versions 1 and 2, and the
 * plain JSON documents the app has always read.
 *
 * The container layout is the one `backend/native_format.py` documents as the
 * development oracle of `engine/crates/styk-formats`: a 56-byte header, then either
 * one zlib-compressed JSON payload (version 1) or a compressed JSON skeleton plus
 * binary sections that the skeleton refers to with marker strings (version 2).
 *
 * Reading is complete for both versions. Writing always produces version 1, which
 * the app reads indefinitely and upgrades on its own next save. Nothing here touches
 * the running app: this layer works on project files only.
 *
 * Limits: a file larger than 256 MB, or a payload that decompresses beyond 256 MB, is
 * refused before it is fully buffered in memory where possible. Files are untrusted
 * input.
 */
import {deflateSync, inflateSync, zstdDecompressSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {extname} from 'node:path';

export const HEADER_SIZE = 56;
export const SECTION_RECORD_SIZE = 64;
export const MAX_BYTES = 256 * 1024 * 1024;

const MAGIC = new Map([
  ['styk', 'STYK'],
  ['stkz', 'STKZ'],
  ['stmv', 'STMV'],
  ['stykmov', 'STMV'],
]);

const MARKER_ARRAY = /^S2B:(u8|u16|u32|i32|f32|f64):(\d+):(\d+):(\d+)$/;
const MARKER_B64 = /^S2S:(\d+):(\d+):(\d+)$/;
const MARKER_DATA = /^S2D:(\d+):(\d+):(\d+):(.*)$/s;
const MARKER_ESCAPE = /^S2E:/;

const TYPE_BYTES = {u8: 1, u16: 2, u32: 4, i32: 4, f32: 4, f64: 8};

export class ContainerError extends Error {}

/** One decompression step with a hard output ceiling, so a damaged file cannot balloon. */
function unpack(codec, stored, rawLength, label) {
  if (rawLength > MAX_BYTES) throw new ContainerError(`The ${label} is larger than this tool accepts.`);
  let raw;
  if (codec === 0) raw = stored;
  else if (codec === 1) {
    try {
      raw = inflateSync(stored, {maxOutputLength: MAX_BYTES});
    } catch (error) {
      throw new ContainerError(`The ${label} is damaged (invalid compressed data).`) ;
    }
  } else if (codec === 2) {
    try {
      raw = zstdDecompressSync(stored, {maxOutputLength: MAX_BYTES});
    } catch {
      throw new ContainerError(`The ${label} is damaged (invalid zstd data).`);
    }
  } else {
    throw new ContainerError(`Unsupported compression in the ${label}. Update the app to open this file.`);
  }
  if (raw.length !== rawLength) throw new ContainerError(`The ${label} is damaged (invalid payload length).`);
  return raw;
}

function checkDigest(raw, digest, label) {
  const sum = createHash('sha256').update(raw).digest();
  if (!sum.equals(digest)) throw new ContainerError(`The ${label} is damaged (payload checksum mismatch).`);
}

function parseHeader(buffer) {
  if (buffer.length < HEADER_SIZE) throw new ContainerError('This file is too short to be a StykAnimate file.');
  const magic = buffer.toString('latin1', 0, 4);
  return {
    magic,
    version: buffer.readUInt8(4),
    codec: buffer.readUInt8(5),
    payloadLength: Number(buffer.readBigUInt64LE(8)),
    storedLength: Number(buffer.readBigUInt64LE(16)),
    digest: buffer.subarray(24, 56),
  };
}

function readTyped(buffer, offset, count, type) {
  const size = TYPE_BYTES[type];
  const out = [];
  for (let i = 0; i < count; i++) {
    const at = offset + i * size;
    if (at + size > buffer.length) throw new ContainerError('A StykAnimate file section is damaged (short read).');
    if (type === 'u8') out.push(buffer.readUInt8(at));
    else if (type === 'u16') out.push(buffer.readUInt16LE(at));
    else if (type === 'u32') out.push(buffer.readUInt32LE(at));
    else if (type === 'i32') out.push(buffer.readInt32LE(at));
    else if (type === 'f32') out.push(buffer.readFloatLE(at));
    else out.push(buffer.readDoubleLE(at));
  }
  return out;
}

/** Replace every marker string in `value` using the raw section payloads. */
function resolveMarkers(value, sections) {
  if (typeof value === 'string') {
    if (MARKER_ESCAPE.test(value)) return value.slice(4);
    const array = MARKER_ARRAY.exec(value);
    if (array) {
      const [, type, sectionText, offsetText, countText] = array;
      const section = sections[Number(sectionText)];
      if (!section) throw new ContainerError('A StykAnimate file section is missing.');
      const offset = Number(offsetText), count = Number(countText), size = TYPE_BYTES[type];
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(count) || count < 0) {
        throw new ContainerError('A StykAnimate file section reference is invalid.');
      }
      if (offset + count * size > section.length) throw new ContainerError('A StykAnimate file section is damaged (short read).');
      return readTyped(section, offset, count, type);
    }
    const b64 = MARKER_B64.exec(value);
    if (b64) {
      const section = sections[Number(b64[1])];
      const offset = Number(b64[2]), length = Number(b64[3]);
      if (!section || offset + length > section.length) throw new ContainerError('A StykAnimate file section is damaged (short read).');
      return section.subarray(offset, offset + length).toString('base64');
    }
    const data = MARKER_DATA.exec(value);
    if (data) {
      const section = sections[Number(data[1])];
      const offset = Number(data[2]), length = Number(data[3]);
      if (!section || offset + length > section.length) throw new ContainerError('A StykAnimate file section is damaged (short read).');
      return data[4] + section.subarray(offset, offset + length).toString('base64');
    }
    return value;
  }
  if (Array.isArray(value)) return value.map(item => resolveMarkers(item, sections));
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) value[key] = resolveMarkers(value[key], sections);
  }
  return value;
}

/**
 * A container as its decoded JSON document, plus what the header said.
 * Accepts `.styk`, `.stkz` and `.stmv` bytes in versions 1 and 2, and the plain JSON
 * documents the app still opens.
 */
export function decodeContainer(buffer, name = 'file') {
  const magic = buffer.toString('latin1', 0, 4);
  if (!['STYK', 'STKZ', 'STMV'].includes(magic)) {
    const text = buffer.toString('utf8').trim();
    if (text.startsWith('{')) {
      try {
        return {document: JSON.parse(text), kind: 'json', version: 0, meta: {name}};
      } catch {
        throw new ContainerError(`The ${name} is damaged (invalid JSON).`);
      }
    }
    throw new ContainerError(`The ${name} is not a StykAnimate project.`);
  }
  const header = parseHeader(buffer);
  if (header.version !== 1 && header.version !== 2) {
    throw new ContainerError(`Unsupported StykAnimate file version in the ${name}. Update the app to open this file.`);
  }
  if (header.payloadLength > MAX_BYTES || header.storedLength > MAX_BYTES) {
    throw new ContainerError(`The ${name} is larger than this tool accepts.`);
  }
  const kind = magic === 'STYK' ? 'styk' : magic === 'STKZ' ? 'stkz' : 'stmv';
  if (header.version === 1) {
    const stored = buffer.subarray(HEADER_SIZE, HEADER_SIZE + header.storedLength);
    if (stored.length !== header.storedLength) throw new ContainerError(`The ${name} is damaged (truncated).`);
    const raw = unpack(header.codec, stored, header.payloadLength, name);
    checkDigest(raw, header.digest, name);
    return {document: JSON.parse(raw.toString('utf8')), kind, version: 1, meta: {name, codec: header.codec}};
  }
  // Version 2: section count, compressed skeleton, section records, payloads.
  const skeletonStart = HEADER_SIZE + 4;
  const skeletonStored = buffer.subarray(skeletonStart, skeletonStart + header.storedLength);
  if (skeletonStored.length !== header.storedLength) throw new ContainerError(`The ${name} is damaged (truncated).`);
  const skeleton = unpack(header.codec, skeletonStored, header.payloadLength, name);
  checkDigest(skeleton, header.digest, name);
  const sectionCount = buffer.readUInt32LE(HEADER_SIZE);
  const recordsStart = skeletonStart + header.storedLength;
  const payloadsStart = recordsStart + sectionCount * SECTION_RECORD_SIZE;
  if (payloadsStart > buffer.length) throw new ContainerError(`The ${name} is damaged (truncated).`);
  const sections = [];
  let cursor = payloadsStart;
  for (let i = 0; i < sectionCount; i++) {
    const at = recordsStart + i * SECTION_RECORD_SIZE;
    const kindByte = buffer.readUInt8(at);
    const codec = buffer.readUInt8(at + 1);
    const rawLength = Number(buffer.readBigUInt64LE(at + 8));
    const storedLength = Number(buffer.readBigUInt64LE(at + 16));
    const digest = buffer.subarray(at + 24, at + 56);
    if (kindByte !== 1 && kindByte !== 2) throw new ContainerError(`The ${name} has an unknown section kind.`);
    const stored = buffer.subarray(cursor, cursor + storedLength);
    if (stored.length !== storedLength) throw new ContainerError(`The ${name} is damaged (truncated).`);
    cursor += storedLength;
    const raw = unpack(codec, stored, rawLength, name);
    checkDigest(raw, digest, name);
    sections.push(raw);
  }
  const document = resolveMarkers(JSON.parse(skeleton.toString('utf8')), sections);
  return {document, kind, version: 2, meta: {name, sections: sectionCount}};
}

/**
 * Version-1 container bytes for a document. `kind` is `styk`, `stkz` or `stmv`.
 * The app reads this forever and re-saves it in its current version.
 */
export function encodeContainer(document, kind = 'styk') {
  const magic = MAGIC.get(kind);
  if (!magic) throw new ContainerError(`Unknown StykAnimate file kind: ${kind}.`);
  const payload = Buffer.from(JSON.stringify(document), 'utf8');
  if (!payload.length || payload.length > MAX_BYTES) {
    throw new ContainerError('The document exceeds the size limit for a StykAnimate file.');
  }
  const stored = deflateSync(payload, {level: 3});
  const header = Buffer.alloc(HEADER_SIZE);
  header.write(magic, 0, 'latin1');
  header.writeUInt8(1, 4);
  header.writeUInt8(1, 5);
  header.writeUInt16LE(0, 6);
  header.writeBigUInt64LE(BigInt(payload.length), 8);
  header.writeBigUInt64LE(BigInt(stored.length), 16);
  createHash('sha256').update(payload).digest().copy(header, 24);
  return Buffer.concat([header, stored]);
}

/** What kind of file a path holds, from its extension. */
export function kindOfPath(path) {
  const ext = extname(path).toLowerCase().replace('.', '');
  return MAGIC.get(ext) ? ext : null;
}

/** A project file on disk as its decoded document. */
export function readProjectFile(path) {
  const buffer = readFileSync(path);
  if (buffer.length > MAX_BYTES) throw new ContainerError('This file is larger than this tool accepts.');
  return decodeContainer(buffer, path);
}
