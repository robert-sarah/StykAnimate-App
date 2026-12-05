import {test} from 'node:test';
import assert from 'node:assert/strict';
import {conformFilm, conformRatio, retimeDocument, speedPlan} from '../lib/conform.mjs';
import {visualConsistency} from '../lib/consistency.mjs';
import {addCaption, addCast, addShot, newFilm} from '../lib/film.mjs';
import {addCue} from '../lib/sound.mjs';
import {newProjectDocument} from '../lib/assembly.mjs';
import {testDocument} from './helpers.mjs';

const plannedFilm = () => {
  const film = newFilm({title: 'Rooftop', fps: 24, width: 1920, height: 1080});
  addCast(film, {name: 'ALICE'});
  addCast(film, {name: 'BOB'});
  addShot(film, {id: 'SH1', start_frame: 0, duration_frames: 48, dialogue: [{character: 'ALICE', line: 'You came.', at_frame: 12}]});
  addShot(film, {id: 'SH2', start_frame: 48, duration_frames: 96});
  addCaption(film, {text: 'You came.', start_frame: 12, end_frame: 36});
  addCue(film, {type: 'sfx', name: 'Door', start_frame: 20, end_frame: 24});
  film.shots[0].project = 'SH1.styk';
  film.shots[1].project = 'SH2.styk';
  return film;
};

test('a film conforms to another frame rate without drift', () => {
  const {film, ratio, from_fps, to_fps} = conformFilm(plannedFilm(), {fps: 30});
  assert.equal(ratio, 30 / 24);
  assert.equal(from_fps, 24);
  assert.equal(to_fps, 30);
  assert.equal(film.fps, 30);
  assert.equal(film.render.fps, 30);

  // 48 frames at 24 fps is 2s: 60 frames at 30 fps.
  assert.equal(film.shots[0].duration_frames, 60);
  assert.equal(film.shots[1].start_frame, 60);
  assert.equal(film.shots[1].duration_frames, 120);
  assert.equal(film.shots[0].dialogue[0].at_frame, 15);
  assert.equal(film.captions[0].start_frame, 15);
  assert.equal(film.captions[0].end_frame, 45);
  assert.equal(film.cues[0].start_frame, 25);
  assert.equal(film.cues[0].end_frame, 30);

  // The whole film keeps its wall-clock length.
  const before = 144 / 24;
  const after = (film.shots[1].start_frame + film.shots[1].duration_frames) / 30;
  assert.equal(after, before);

  assert.throws(() => conformRatio(24, 0), /positive/);
  assert.equal(conformRatio(24, 24).note, 'already at the target rate');
});

test('a shot slows down or speeds up with a plan that says what to do', () => {
  const shot = {id: 'SH1', duration_frames: 48};
  const slow = speedPlan(shot, {speed: 0.5, fps: 24});
  assert.equal(slow.to_frames, 96);
  assert.equal(slow.kind, 'slow motion');
  assert.match(slow.note, /inbetweens/);

  const fast = speedPlan(shot, {speed: 2, fps: 24});
  assert.equal(fast.to_frames, 24);
  assert.equal(fast.kind, 'fast motion');
  assert.match(fast.note, /drop frames/);

  assert.throws(() => speedPlan(shot, {speed: 0}), /positive/);
});

test('a project retimes by scaling its tick durations', () => {
  const document = testDocument();
  const result = retimeDocument(document, {speed: 0.5});
  assert.equal(result.ticks_before, 7);
  assert.equal(result.ticks_after, 14);
  assert.equal(document.keyframes[0].duration_raw, 12);
  assert.equal(document.keyframes[1].duration_raw, 2);
  assert.ok(document.duration_seconds > 0.25, 'the film is twice as long');
  assert.throws(() => retimeDocument(document, {speed: -1}), /positive/);
});

test('visual continuity catches drift between shots', () => {
  const film = plannedFilm();
  const aliceProject = newProjectDocument({
    title: 'SH1', canvas: {width: 1920, height: 1080}, fps: 24,
    cast: [{name: 'ALICE', color_rgb: [26, 115, 232]}, {name: 'BOB', color_rgb: [218, 82, 68]}],
    hold_ticks: 48,
  });
  const bobProject = newProjectDocument({
    title: 'SH2', canvas: {width: 1920, height: 1080}, fps: 24,
    cast: [{name: 'ALICE', color_rgb: [26, 115, 232]}, {name: 'BOB', color_rgb: [218, 82, 68]}],
    hold_ticks: 96,
  });

  const clean = visualConsistency(film, {SH1: aliceProject, SH2: bobProject});
  assert.equal(clean.ok, true, clean.problems.join('\n'));
  assert.equal(clean.checked_shots.length, 2);

  // A recoloured figure cuts badly: a problem.
  const drift = structuredClone(bobProject);
  drift.figure_types[1].segments.forEach(segment => { segment.color_rgb = [40, 200, 40]; });
  const recoloured = visualConsistency(film, {SH1: aliceProject, SH2: drift});
  assert.equal(recoloured.ok, false);
  assert.match(recoloured.problems.join('\n'), /BOB.*rgb\(40,200,40\)/);

  // A wrong canvas and a wrong rate are problems too.
  const wrongCanvas = structuredClone(aliceProject);
  wrongCanvas.canvas_width = 1280;
  wrongCanvas.canvas_height = 720;
  wrongCanvas.fps = 30;
  const wrong = visualConsistency(film, {SH1: wrongCanvas});
  assert.equal(wrong.ok, false);
  assert.match(wrong.problems.join('\n'), /canvas is 1280×720/);
  assert.match(wrong.problems.join('\n'), /runs at 30 fps/);

  // A shot whose project runs a different length warns.
  const short = structuredClone(aliceProject);
  short.keyframes[0].duration_raw = 12;
  const lengths = visualConsistency(film, {SH1: short});
  assert.equal(lengths.ok, true);
  assert.match(lengths.warnings.join('\n'), /holds 12 ticks but the plan gives it 48/);

  // A named but unopened project warns; an impossible camera is a problem.
  const unopened = visualConsistency(film, {});
  assert.match(unopened.warnings.join('\n'), /named but not open/);
  const broken = structuredClone(aliceProject);
  broken.keyframes[0].camera = {is_default: false, x: 0, y: 0, scale: 0, angle_rad: 0};
  assert.match(visualConsistency(film, {SH1: broken}).problems.join('\n'), /impossible camera scale/);
});
