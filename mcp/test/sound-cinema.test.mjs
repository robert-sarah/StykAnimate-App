import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CUE_TYPES, addCue, adrSheet, cueSheet, cueSheetCsv, loudnessPlan, removeCue, timecode} from '../lib/sound.mjs';
import {CINEMA_MOVES, TRANSITIONS, applyCinematicCamera, applyTransition, cinematicCameraFrames, transitionPlan} from '../lib/cinema.mjs';
import {getCamera, getPose, insertKeyframe, setCamera, setPose, timeline} from '../lib/document.mjs';
import {addCast, addShot, newFilm} from '../lib/film.mjs';
import {testDocument} from './helpers.mjs';

const filmWithShot = () => {
  const film = newFilm({title: 'Rooftop', fps: 24});
  addCast(film, {name: 'ALICE'});
  addShot(film, {
    id: 'SH1', start_frame: 0, duration_frames: 48,
    dialogue: [{character: 'ALICE', line: 'You came.'}],
    sound: 'city hum',
  });
  return film;
};

test('sound cues carry the mix plan', () => {
  const film = filmWithShot();
  const music = addCue(film, {type: 'music', name: 'Main theme', shot_id: 'SH1'});
  assert.equal(music.start_frame, 0);
  assert.equal(music.end_frame, 48);
  assert.equal(music.gain_db, -12, 'music sits under dialogue by default');

  const hit = addCue(film, {type: 'sfx', name: 'Door, heavy', start_frame: 12, end_frame: 16, gain_db: -3, notes: 'one hit, short tail'});
  assert.equal(hit.gain_db, -3);
  assert.throws(() => addCue(film, {type: 'cymbal', name: 'x'}), /Unknown cue type/);
  assert.throws(() => addCue(film, {type: 'sfx', name: ''}), /needs a name/);
  assert.throws(() => addCue(film, {type: 'sfx', name: 'x', shot_id: 'SH9'}), /No shot SH9/);
  assert.throws(() => addCue(film, {type: 'sfx', name: 'x', start_frame: 10, end_frame: 5}), /ends before it starts/);
  assert.ok(CUE_TYPES.includes('ambience'));

  const sheet = cueSheet(film);
  assert.match(sheet, /Rooftop — sound cue sheet/);
  assert.match(sheet, /\[MUSIC\]  Main theme/);
  assert.match(sheet, /00:00:00:12–00:00:00:16/);
  assert.match(sheet, /one hit, short tail/);

  const csv = cueSheetCsv(film);
  const lines = csv.split('\n');
  assert.equal(lines[0], 'id,type,name,shot,start_frame,end_frame,start_tc,end_tc,gain_db,notes');
  assert.equal(lines.length, 3);
  assert.match(csv, /one hit, short tail/);

  assert.equal(removeCue(film, hit.id).id, hit.id);
  assert.throws(() => removeCue(film, 'nope'), /No sound cue/);
});

test('timecode reads like an edit list', () => {
  assert.equal(timecode(0, 24), '00:00:00:00');
  assert.equal(timecode(24, 24), '00:00:01:00');
  assert.equal(timecode(24 * 60 + 23, 24), '00:01:00:23');
});

test('the ADR sheet lists what the booth records', () => {
  const film = filmWithShot();
  addShot(film, {
    id: 'SH2', start_frame: 48, duration_frames: 24,
    dialogue: [{character: 'BOB', line: 'I always do. You know that.'}],
  });
  const sheet = adrSheet(film);
  assert.match(sheet, /dialogue recording sheet/);
  assert.match(sheet, /CUE 001  shot SH1  ALICE/);
  assert.match(sheet, /"You came\."/);
  assert.match(sheet, /CUE 002  shot SH2  BOB/);
  assert.match(sheet, /take: ____/);
});

test('the loudness plan keeps dialogue intelligible', () => {
  const plan = loudnessPlan(newFilm());
  assert.equal(plan.target_lufs, -14);
  assert.equal(plan.dialogue.target_lufs, -14);
  assert.ok(plan.music.gain_db < 0 && plan.music.gain_db > plan.ambience.gain_db);
  assert.ok(plan.rules.some(rule => rule.includes('Silence')));
});

test('every cinema move produces a finite, shaped gesture', () => {
  for (const name of CINEMA_MOVES) {
    const frames = cinematicCameraFrames(name, {count: 12, strength: 1});
    assert.equal(frames.length, 12);
    for (const frame of frames) {
      for (const value of [frame.x, frame.y, frame.scale, frame.angle_rad]) {
        assert.ok(Number.isFinite(value), `${name} stays finite`);
      }
    }
  }
  const push = cinematicCameraFrames('push_in', {count: 11});
  assert.ok(push.at(-1).scale > push[0].scale, 'a push in grows');
  const pull = cinematicCameraFrames('pull_back', {count: 11});
  assert.ok(pull.at(-1).scale < pull[0].scale, 'a pull back shrinks');
  const whip = cinematicCameraFrames('whip_pan', {count: 11});
  assert.ok(Math.abs(whip.at(-1).x) > Math.abs(whip[0].x), 'a whip travels');
  const crane = cinematicCameraFrames('crane_up', {count: 11});
  assert.ok(crane.at(-1).y < crane[0].y, 'a crane rises');
  assert.throws(() => cinematicCameraFrames('spin'), /Unknown cinema move/);
});

test('a cinema move lays cameras across the range', () => {
  const document = testDocument();
  const result = applyCinematicCamera(
    document, 'push_in', {fromTick: 0, toTick: 6},
    {timeline, getCamera, setCamera},
  );
  assert.equal(result.keyframes.length, 2);
  assert.ok(getCamera(document, 1).scale > getCamera(document, 0).scale, 'the camera pushes in over the range');
  assert.equal(getCamera(document, 0).is_default, false);
  assert.throws(
    () => applyCinematicCamera(document, 'push_in', {fromTick: 99, toTick: 120}, {timeline, getCamera, setCamera}),
    /No keyframe in that tick range/,
  );
});

test('transitions say what is keyed and what happens in the edit', () => {
  for (const type of TRANSITIONS) {
    const plan = transitionPlan(type, {fps: 24});
    assert.equal(plan.type, type);
    assert.ok(plan.edit.length > 10);
  }
  assert.equal(transitionPlan('cut', {fps: 24}).runs_frames, 0);
  assert.equal(transitionPlan('dissolve', {fps: 24, frames: 12}).runs_frames, 12);
  assert.equal(transitionPlan('fade_black', {fps: 24}).keyed_in_project, true);
  assert.equal(transitionPlan('whip', {fps: 24}).keyed_in_project, false);
  assert.throws(() => transitionPlan('star wipe'), /Unknown transition/);
});

test('a fade is keyed through figure opacity', () => {
  const document = testDocument();
  const result = applyTransition(document, 'fade_black', {frames: 3, where: 'both'}, {insertKeyframe, setPose, getPose, timeline});
  assert.equal(result.keyed, true);
  assert.equal(result.fade_in.length, 3);
  assert.equal(result.fade_out.length, 3);
  assert.equal(document.keyframes.length, 8);
  const first = getPose(document, 1, 0);
  const last = getPose(document, 1, document.keyframes.length - 1);
  assert.ok(first.opacity < 0.5, 'the film fades in from nothing');
  assert.ok(last.opacity < 0.5, 'the film fades out to nothing');
  const middle = getPose(document, 1, 4);
  assert.equal(middle.opacity, 1, 'the middle of the film is fully visible');

  const planned = applyTransition(document, 'dissolve', {frames: 12}, {insertKeyframe, setPose, getPose, timeline});
  assert.equal(planned.keyed, false);
  assert.match(planned.plan, /overlap/);
});
