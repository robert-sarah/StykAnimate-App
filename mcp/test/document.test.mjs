import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCameraMove, deleteKeyframe, getCamera, getPose, insertKeyframe, interpolateBetween,
  keyframeAtTick, listAudio, listFigures, listLayers, listObjects, sceneInfo, setCamera,
  setPose, shortestTurn, timeline, validateDocument,
} from '../lib/document.mjs';
import {testDocument} from './helpers.mjs';

test('the timeline counts ticks the way the editor does', () => {
  const entries = timeline(testDocument());
  assert.deepEqual(entries.map(entry => [entry.index, entry.start, entry.count]), [[0, 0, 6], [1, 6, 1]]);
  assert.equal(keyframeAtTick(testDocument(), 6).index, 1);
  assert.equal(keyframeAtTick(testDocument(), 5).index, 0);
});

test('scene facts name what the film holds', () => {
  const info = sceneInfo(testDocument());
  assert.equal(info.fps, 24);
  assert.equal(info.keyframes, 2);
  assert.equal(info.figure_types, 1);
  assert.equal(info.duration_ticks, 7);
  assert.equal(info.name, 'Test film');
  assert.equal(info.audio, 1);
  assert.equal(listFigures(testDocument())[0].segment_count, 3);
  assert.equal(listObjects(testDocument())[0].unique_id, 1);
  assert.equal(listLayers(testDocument())[0].name, 'Layer 1');
  assert.equal(listAudio(testDocument())[0].name, 'Music');
});

test('a pose is read and written with validation', () => {
  const document = testDocument();
  const pose = getPose(document, 1, 0);
  assert.equal(pose.root_x, 240);
  assert.deepEqual(pose.angles, [0, 0, 0]);

  setPose(document, 1, 0, {root_x: 300, angles: [0.5, -0.25, 0]});
  assert.equal(getPose(document, 1, 0).root_x, 300);
  assert.deepEqual(getPose(document, 1, 0).angles, [0.5, -0.25, 0]);

  assert.throws(() => setPose(document, 1, 0, {angles: [1, 2, 3, 4]}), /3 segments/);
  assert.throws(() => setPose(document, 1, 0, {root_x: Number.NaN}), /finite/);
  assert.throws(() => setPose(document, 1, 0, {moon: 1}), /Unknown pose field/);
  assert.throws(() => setPose(document, 9, 0, {}), /No figure 9/);
});

test('the shortest turn never spins the long way', () => {
  const from = Math.PI * 0.9;
  const to = -Math.PI * 0.9;
  const turned = shortestTurn(from, to);
  assert.ok(Math.abs(turned - from) < Math.PI, 'turns under half a circle');
});

test('inbetweens ease between two keyframes', () => {
  const document = testDocument();
  const result = interpolateBetween(document, 0, 1, 3, {ease: 'linear'});
  assert.deepEqual(result.inserted, [1, 2, 3]);
  assert.equal(document.keyframes.length, 5);
  const middle = getPose(document, 1, 2);
  assert.ok(Math.abs(middle.root_x - 270) < 1e-9, `root_x eases to 270, got ${middle.root_x}`);
  // The angle moves 0 -> PI across the shortest turn, which is +PI.
  assert.ok(Math.abs(getPose(document, 1, 2).angles[1] - Math.PI / 2) < 1e-9);
  // Identities stay unique when keyframes are cloned.
  const ids = document.keyframes.map(frame => frame._styk.frameId);
  assert.equal(new Set(ids).size, ids.length);
});

test('keyframes insert and delete', () => {
  const document = testDocument();
  const inserted = insertKeyframe(document, 0, {duration_raw: 2});
  assert.equal(inserted, 1);
  assert.equal(document.keyframes.length, 3);
  assert.equal(document.keyframes[1].duration_raw, 2);
  const removed = deleteKeyframe(document, 1);
  assert.equal(removed.index, 1);
  assert.equal(document.keyframes.length, 2);
  assert.throws(() => {
    const one = testDocument();
    one.keyframes = [one.keyframes[0]];
    deleteKeyframe(one, 0);
  }, /at least one keyframe/);
});

test('camera values move and reset', () => {
  const document = testDocument();
  setCamera(document, 0, {x: 10, y: -5, scale: 1.2});
  const camera = getCamera(document, 0);
  assert.equal(camera.x, 10);
  assert.equal(camera.is_default, false);
  setCamera(document, 0, {is_default: true});
  assert.equal(getCamera(document, 0).is_default, true);
});

test('a camera move covers the tick range it is given', () => {
  const document = testDocument();
  applyCameraMove(document, {type: 'pan', dx: 100}, {fromTick: 0, toTick: 6});
  assert.equal(getCamera(document, 0).x, 0);
  assert.equal(getCamera(document, 1).x, 100);
  applyCameraMove(document, {type: 'shake', amplitude: 4}, {fromTick: 0, toTick: 6});
  assert.equal(getCamera(document, 1).is_default, false);
  assert.throws(() => applyCameraMove(document, {type: 'wobble'}, {fromTick: 0, toTick: 6}), /Unknown camera move/);
});

test('validation names what is wrong', () => {
  const document = testDocument();
  assert.equal(validateDocument(document).ok, true);
  document.keyframes[0].objects[0].figure_type_id = 99;
  const report = validateDocument(document);
  assert.equal(report.ok, false);
  assert.match(report.problems[0], /unknown figure type 99/);
});
