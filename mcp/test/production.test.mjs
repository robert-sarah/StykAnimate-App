import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PRESETS, applyMotion, motionFrames, rigRoles} from '../lib/motion.mjs';
import {shotLipSync, visemeCatalog, visemeTrack, wordVisemes} from '../lib/lipsync.mjs';
import {creditsRoll, titleCard, titleCaptions} from '../lib/titles.mjs';
import {DELIVERY_PRESETS, applyDeliveryPreset, filmReport} from '../lib/report.mjs';
import {getPose, insertKeyframe, setPose} from '../lib/document.mjs';
import {addCaption, addCast, addShot, newFilm} from '../lib/film.mjs';
import {testDocument} from './helpers.mjs';

const RIG = {torso: 0, arm_l: 1, arm_r: 2};

test('the rig roles come out of the segment tree', () => {
  const roles = rigRoles(testDocument().figure_types[0]);
  assert.equal(roles.torso, 0);
  assert.equal(roles.arm_l, 1);
  assert.equal(roles.arm_r, 2);
});

test('every preset produces finite motion with professional staging', () => {
  for (const name of PRESETS) {
    const frames = motionFrames(name, {count: 12});
    assert.equal(frames.length, 12, `${name} produces 12 frames`);
    for (const frame of frames) {
      for (const value of [frame.root_dx, frame.root_dy, frame.rotate, ...Object.values(frame.angles)]) {
        assert.ok(Number.isFinite(value), `${name} keeps every value finite`);
      }
    }
  }
  // A walk alternates legs in counter-phase and advances forward.
  const walk = motionFrames('walk', {count: 16});
  assert.ok(walk[0].angles.leg_l * walk[8].angles.leg_l <= 0, 'legs alternate');
  assert.ok(walk.every(frame => frame.root_dx > 0), 'a walk travels forward');
  // A punch peaks in its action stage, not at the first frame.
  const punch = motionFrames('punch', {count: 10});
  assert.ok(Math.abs(punch[4].angles.arm_r) > Math.abs(punch[0].angles.arm_r), 'the punch lands mid-move');
  // A jump rises above its starting height.
  const jump = motionFrames('jump', {count: 18});
  assert.ok(jump.some(frame => frame.root_dy < -10), 'the jump gets airborne');
  assert.throws(() => motionFrames('backflip'), /Unknown motion preset/);
});

test('a motion preset animates a figure across keyframes', () => {
  const document = testDocument();
  const result = applyMotion(
    document,
    {uniqueId: 1, keyframeIndex: 0, preset: 'walk', count: 4, rig: RIG},
    {getPose, setPose, insertKeyframe},
  );
  assert.equal(result.frames, 4);
  assert.equal(result.keyframes.length, 4);
  assert.equal(document.keyframes.length, 5);
  const first = getPose(document, 1, 0);
  const last = getPose(document, 1, 3);
  assert.ok(last.root_x > first.root_x, 'the figure walks across the canvas');
  assert.ok(last.angles[1] !== first.angles[1], 'the arm swings');
  assert.throws(() => applyMotion(
    document,
    {uniqueId: 99, keyframeIndex: 0, preset: 'walk', rig: RIG},
    {getPose, setPose, insertKeyframe},
  ), /not in keyframe/);
});

test('a line becomes a timed viseme track', () => {
  const track = visemeTrack('You came.', {character: 'ALICE', start_frame: 24, fps: 24});
  assert.equal(track.character, 'ALICE');
  assert.equal(track.start_frame, 24);
  assert.ok(track.end_frame > 24, 'the line takes time');
  assert.ok(track.cues.length >= 3, 'words break into mouth shapes');
  assert.equal(track.cues[0].word, 'You');
  for (const cue of track.cues) {
    assert.ok(cue.open >= 0 && cue.open <= 1);
    assert.ok(cue.description.length > 3);
  }
  // A closed-lip consonant closes the mouth.
  assert.deepEqual(wordVisemes('Bob'), ['MBP', 'O', 'MBP']);
  assert.deepEqual(visemeCatalog().AA, 'mouth wide open (ah)');
});

test('a shot dialogue becomes one track per line', () => {
  const shot = {
    id: 'SH1',
    dialogue: [
      {character: 'ALICE', line: 'You came.'},
      {character: 'BOB', line: 'I always do.'},
    ],
  };
  const result = shotLipSync(shot, {fps: 24, start_frame: 0});
  assert.equal(result.tracks.length, 2);
  assert.equal(result.tracks[0].character, 'ALICE');
  assert.ok(result.tracks[1].start_frame >= result.tracks[0].end_frame, 'lines do not overlap');
});

test('titles stay inside the title-safe area with fade timing', () => {
  const card = titleCard({title: 'Rooftop', subtitle: 'a stickman film', placement: 'center'});
  assert.equal(card.kind, 'title_card');
  assert.ok(card.title_y > card.safe_area.top && card.title_y < card.safe_area.bottom);
  assert.equal(card.timing.total_frames, card.timing.hold_frames + card.timing.fade_in_frames * 2);
  const third = titleCard({title: 'Chapter one', placement: 'lower_third'});
  assert.equal(third.align, 'left');
  assert.ok(third.title_y > third.subtitle_y - 200);

  const credits = creditsRoll({
    credits: [{role: 'Directed by', name: 'A. Director'}, {role: 'Animated by', name: 'B. Animator'}],
    style: 'cards',
    seconds_per_card: 2,
    fps: 24,
  });
  assert.equal(credits.entries.length, 2);
  assert.equal(credits.total_frames, 96);
  const captions = titleCaptions(credits, {start_frame: 100, fps: 24});
  assert.equal(captions.length, 2);
  assert.equal(captions[0].start_frame, 100);
  assert.match(captions[1].text, /B\. Animator/);
});

test('the film report reads like a director checklist', () => {
  const film = newFilm({title: 'Rooftop', fps: 24});
  addCast(film, {name: 'ALICE'});
  addShot(film, {id: 'SH1', start_frame: 0, duration_frames: 48, dialogue: [{character: 'ALICE', line: 'You came.'}]});
  addShot(film, {id: 'SH2', start_frame: 48, duration_frames: 120});
  addCaption(film, {text: 'You came.', start_frame: 0, end_frame: 48});
  const report = filmReport(film);
  assert.equal(report.length.frames, 168);
  assert.equal(report.length.readable, '0:07');
  assert.equal(report.shots.count, 2);
  assert.equal(report.shots.pacing, 'standard storytelling');
  assert.equal(report.dialogue.words, 2);
  assert.equal(report.captions.count, 1);
  assert.equal(report.delivery.shots_without_projects, 2);
  assert.equal(report.ready_to_render, true);

  const empty = filmReport(newFilm());
  assert.equal(empty.ready_to_render, false);
  assert.match(empty.notes.join('\n'), /no shots yet/);
});

test('delivery presets master the film', () => {
  const film = newFilm({title: 'Rooftop'});
  const render = applyDeliveryPreset(film, 'vertical');
  assert.equal(render.width, 1080);
  assert.equal(render.height, 1920);
  assert.equal(render.fps, 30);
  assert.equal(film.canvas.height, 1920);
  assert.throws(() => applyDeliveryPreset(film, 'hologram'), /Unknown delivery preset/);
  assert.ok(Object.keys(DELIVERY_PRESETS).includes('film_1080p'));
});
