/**
 * Small synthetic documents and containers for the MCP tests. The repository's
 * recorded fixtures are frozen (`AGENTS.md`); these tests build their own data.
 */
import {createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

export function testDocument() {
  return {
    version: 5,
    canvas_width: 960,
    canvas_height: 540,
    fps: 24,
    auto_easing: false,
    auto_easing_disabled_raw: 1,
    auto_easing_source: 'file',
    backgrounds: [],
    figure_types: [
      {
        figure_type_id: 1,
        name: 'Blue',
        segment_count: 3,
        segments: [
          {segment_id: 1, parent_id: 0, length: 40, angle_rad: 0, thickness: 3, bend_rad: 0, segment_type: 'line', color_rgb: [0, 0, 255]},
          {segment_id: 2, parent_id: 1, length: 30, angle_rad: 0, thickness: 3, bend_rad: 0, segment_type: 'line', color_rgb: [0, 0, 255]},
          {segment_id: 3, parent_id: 1, length: 30, angle_rad: 0, thickness: 3, bend_rad: 0, segment_type: 'line', color_rgb: [0, 0, 255]},
        ],
        polyfills: [],
        image_assets: [],
        text_assets: [],
      },
    ],
    keyframes: [
      {
        duration_raw: 6,
        background_id: 0,
        background_id_b: 0,
        background_mix: 0,
        camera: {is_default: true, x: 0, y: 0, scale: 1, angle_rad: 0},
        objects: [
          {
            object_slot: 0, unique_id: 1, figure_type_id: 1,
            root_x: 240, root_y: 160, scale: 1,
            angles: [0, 0, 0], len_flag: 0, lengths: [], bend_flag: 0, bends: [],
            join: null, color_override_raw: 0, color_override_rgb: [0, 0, 0],
            color_override_mix: 0, transparency: 0, opacity: 1,
          },
        ],
        object_draw_order: [0],
        object_draw_order_unique_ids: [1],
        _styk: {frameId: 'frame-a'},
        inbetweens: [],
        hidden: false,
      },
      {
        duration_raw: 1,
        background_id: 0,
        background_id_b: 0,
        background_mix: 0,
        camera: {is_default: true, x: 0, y: 0, scale: 1, angle_rad: 0},
        objects: [
          {
            object_slot: 0, unique_id: 1, figure_type_id: 1,
            root_x: 300, root_y: 160, scale: 1,
            angles: [0, Math.PI, 0], len_flag: 0, lengths: [], bend_flag: 0, bends: [],
            join: null, color_override_raw: 0, color_override_rgb: [0, 0, 0],
            color_override_mix: 0, transparency: 0, opacity: 1,
          },
        ],
        object_draw_order: [0],
        object_draw_order_unique_ids: [1],
        _styk: {frameId: 'frame-b'},
        inbetweens: [],
        hidden: false,
      },
    ],
    _styk: {
      format: 'styk',
      format_version: 2,
      name: 'Test film',
      layers: [{id: 'l1', name: 'Layer 1'}],
      frameSources: {},
      layerSheet: null,
      audio: {tracks: [{name: 'Music', clips: []}]},
    },
    total_output_frames: 7,
    duration_seconds: 7 / 24,
  };
}

/** A version-2 container: JSON skeleton with marker strings and one binary section. */
export function buildVersion2Container(document, {arrayMarker, arrayValues} = {}) {
  const skeletonObject = {...document};
  const sections = [];
  if (arrayMarker && arrayValues) {
    const payload = Buffer.alloc(arrayValues.length * 8);
    arrayValues.forEach((value, i) => payload.writeDoubleLE(value, i * 8));
    sections.push({kind: 1, codec: 0, payload});
    skeletonObject._lifted = arrayMarker;
  }
  const skeleton = Buffer.from(JSON.stringify(skeletonObject), 'utf8');
  const stored = deflateSync(skeleton, {level: 3});
  const header = Buffer.alloc(56);
  header.write('STYK', 0, 'latin1');
  header.writeUInt8(2, 4);
  header.writeUInt8(1, 5);
  header.writeBigUInt64LE(BigInt(skeleton.length), 8);
  header.writeBigUInt64LE(BigInt(stored.length), 16);
  createHash('sha256').update(skeleton).digest().copy(header, 24);
  const count = Buffer.alloc(4);
  count.writeUInt32LE(sections.length, 0);
  const records = [];
  const payloads = [];
  for (const section of sections) {
    const record = Buffer.alloc(64);
    record.writeUInt8(section.kind, 0);
    record.writeUInt8(section.codec, 1);
    record.writeBigUInt64LE(BigInt(section.payload.length), 8);
    record.writeBigUInt64LE(BigInt(section.payload.length), 16);
    createHash('sha256').update(section.payload).digest().copy(record, 24);
    records.push(record);
    payloads.push(section.payload);
  }
  return Buffer.concat([header, count, stored, ...records, ...payloads]);
}

export function scratchDir(prefix = 'styk-mcp-test-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function writeProject(dir, name, buffer) {
  const path = join(dir, name);
  writeFileSync(path, buffer);
  return path;
}
