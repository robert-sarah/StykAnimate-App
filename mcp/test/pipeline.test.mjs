import {test} from 'node:test';
import assert from 'node:assert/strict';
import {shotListSheet, storyboardSvg} from '../lib/storyboard.mjs';
import {SCENE_TEMPLATES, sceneList, scenePlan, setShotScene} from '../lib/scenes.mjs';
import {STICKMAN_RIG, newProjectDocument, stickmanFigureType} from '../lib/assembly.mjs';
import {addCast, addShot, newFilm} from '../lib/film.mjs';
import {decodeContainer, encodeContainer} from '../lib/container.mjs';
import {getPose, insertKeyframe, setPose, timeline} from '../lib/document.mjs';
import {applyMotion} from '../lib/motion.mjs';

const filledFilm = () => {
  const film = newFilm({title: 'Rooftop', fps: 24});
  addCast(film, {name: 'ALICE'});
  addCast(film, {name: 'BOB'});
  addShot(film, {
    id: 'SH1', title: 'wide', start_frame: 0, duration_frames: 48, framing: 'wide',
    camera: {type: 'pan', dx: 100}, action: 'They meet at the edge of the roof.',
    dialogue: [{character: 'ALICE', line: 'You came.'}, {character: 'BOB', line: 'I always do.'}],
    sound: 'city hum',
  });
  addShot(film, {
    id: 'SH2', title: 'close-up', start_frame: 48, duration_frames: 36, framing: 'close-up',
    camera: {type: 'zoom'}, action: 'A drone rises behind them & hovers.',
    dialogue: [{character: 'ALICE', line: 'Look out!'}],
  });
  return film;
};

test('a storyboard sheet draws every shot as a panel', () => {
  const pages = storyboardSvg(filledFilm(), {columns: 2, rows: 1});
  assert.equal(pages.length, 1);
  const svg = pages[0];
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /Rooftop/);
  assert.match(svg, /SH1 · wide · 48f \(2\.0s\)/);
  assert.match(svg, /SH2 · close-up/);
  assert.match(svg, /ALICE: You came\./);
  assert.match(svg, /SFX: city hum/);
  // The camera move is drawn, and the shot's text is escaped.
  assert.match(svg, /stroke="#b3261e"/);
  assert.ok(!svg.includes('drone rises behind them & hovers'), 'raw ampersands never reach the XML');
  assert.match(svg, /&/);

  const wide = storyboardSvg(filledFilm(), {columns: 3, rows: 1});
  assert.equal(wide.length, 1);
  const many = storyboardSvg(filledFilm(), {columns: 1, rows: 1});
  assert.equal(many.length, 2, 'two shots on a 1×1 sheet are two pages');

  const empty = storyboardSvg(newFilm({title: 'Empty'}));
  assert.equal(empty.length, 1, 'an empty film is one empty page');
});

test('the shot list sheet reads like a production document', () => {
  const sheet = shotListSheet(filledFilm());
  assert.match(sheet, /Rooftop — shot list/);
  assert.match(sheet, /SH1  wide  \[wide\]/);
  assert.match(sheet, /frames 0-48 \(2\.0s\)/);
  assert.match(sheet, /BOB: I always do\./);
  assert.match(sheet, /camera: zoom/);
});

test('scene templates plan the background layers', () => {
  const list = sceneList();
  assert.ok(list.length >= 6);
  assert.ok(list.some(scene => scene.id === 'rooftop'));
  const plan = scenePlan('rooftop', {width: 1280, height: 720});
  assert.equal(plan.canvas.width, 1280);
  assert.equal(plan.layers.length, SCENE_TEMPLATES.rooftop.layers.length);
  assert.equal(plan.layers[0].parallax, 0, 'the sky does not scroll');
  assert.ok(plan.layers.at(-1).parallax > 0, 'the foreground scrolls fastest');
  assert.ok(plan.props.length >= 3);
  assert.ok(plan.lighting.length > 10);
  assert.equal(scenePlan('street', {flip: true}).layers[1].scroll < 0, true);
  assert.throws(() => scenePlan('moon base'), /Unknown scene template/);
});

test('a scene template attaches to a shot', () => {
  const film = filledFilm();
  const shot = setShotScene(film, 'SH2', 'street');
  assert.equal(shot.scene_template, 'street');
  assert.throws(() => setShotScene(film, 'SH9', 'street'), /No shot SH9/);
  assert.throws(() => setShotScene(film, 'SH1', 'moon base'), /Unknown scene template/);
});

test('a generated project is a real file with cast on the stage', () => {
  const document = newProjectDocument({
    title: 'SH1',
    canvas: {width: 1280, height: 720},
    fps: 24,
    cast: [{name: 'ALICE'}, {name: 'BOB', color_rgb: [200, 40, 40]}],
  });
  assert.equal(document.canvas_width, 1280);
  assert.equal(document.figure_types.length, 2);
  assert.equal(document.figure_types[0].segment_count, 10);
  assert.deepEqual(document.figure_types[1].segments[0].color_rgb, [200, 40, 40]);
  assert.equal(document.keyframes[0].objects.length, 2);
  assert.ok(document.keyframes[0].objects[1].root_x > document.keyframes[0].objects[0].root_x, 'the cast stands side by side');
  assert.equal(document.keyframes[0].objects[0].angles.length, 10);

  // It round-trips through a container and stays editable.
  const back = decodeContainer(encodeContainer(document, 'styk')).document;
  assert.deepEqual(back, document);

  // The generated rig drives the motion library out of the box.
  const result = applyMotion(
    back,
    {uniqueId: 1, keyframeIndex: 0, preset: 'walk', count: 4, rig: STICKMAN_RIG},
    {getPose, setPose, insertKeyframe},
  );
  assert.equal(result.frames, 4);
  const start = getPose(back, 1, 0);
  const last = getPose(back, 1, 3);
  assert.ok(last.root_x > start.root_x, 'the figure walks forward from its place on the stage');
  assert.ok(timeline(back).length === 4);
});

test('the stickman figure type maps to the motion roles', () => {
  const type = stickmanFigureType(7, 'Hero');
  assert.equal(type.figure_type_id, 7);
  assert.equal(type.segments.length, 10);
  assert.equal(type.segments[1].segment_type, 'circle', 'the head is a circle');
  assert.equal(STICKMAN_RIG.forearm_r, 5);
  assert.equal(type._stykRig.leg_l, 6);
});
