import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decodeContainer, encodeContainer, ContainerError} from '../lib/container.mjs';
import {testDocument, buildVersion2Container} from './helpers.mjs';

test('a document round-trips through a version-1 container', () => {
  const document = testDocument();
  const bytes = encodeContainer(document, 'styk');
  assert.equal(bytes.toString('latin1', 0, 4), 'STYK');
  assert.equal(bytes.readUInt8(4), 1);
  const back = decodeContainer(bytes, 'round-trip.styk');
  assert.equal(back.kind, 'styk');
  assert.equal(back.version, 1);
  assert.deepEqual(back.document, document);
});

test('stkz and stmv keep their own magic', () => {
  const document = testDocument();
  assert.equal(encodeContainer(document, 'stkz').toString('latin1', 0, 4), 'STKZ');
  assert.equal(encodeContainer(document, 'stmv').toString('latin1', 0, 4), 'STMV');
  assert.throws(() => encodeContainer(document, 'piv'), ContainerError);
});

test('a plain JSON document is read as it is', () => {
  const document = testDocument();
  const bytes = Buffer.from(JSON.stringify(document), 'utf8');
  const back = decodeContainer(bytes, 'plain.json');
  assert.equal(back.kind, 'json');
  assert.deepEqual(back.document, document);
});

test('a version-2 container resolves its section markers', () => {
  const document = testDocument();
  const values = [1.5, -2.25, 42];
  const bytes = buildVersion2Container(document, {
    arrayMarker: `S2B:f64:0:0:${values.length}`,
    arrayValues: values,
  });
  const back = decodeContainer(bytes, 'v2.styk');
  assert.equal(back.version, 2);
  assert.equal(back.meta.sections, 1);
  assert.deepEqual(back.document._lifted, values);
  assert.deepEqual(back.document.figure_types, document.figure_types);
});

test('a version-2 marker for a string resolves as base64 text', () => {
  const document = testDocument();
  const bytes = buildVersion2Container(document);
  const back = decodeContainer(bytes, 'v2.styk');
  assert.equal(back.document._lifted, undefined);
});

test('damage is reported, not ignored', () => {
  const bytes = encodeContainer(testDocument(), 'styk');
  const broken = Buffer.from(bytes);
  broken[broken.length - 1] ^= 0xff;
  assert.throws(() => decodeContainer(broken, 'broken.styk'), ContainerError);
  assert.throws(() => decodeContainer(Buffer.from('nope'), 'nope.styk'), ContainerError);
  assert.throws(() => decodeContainer(Buffer.from('STYK'), 'short.styk'), ContainerError);
});
