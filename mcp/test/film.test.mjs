import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  addCaption, addCast, addShot, captionsToSrt, continuityCheck, newFilm, parseScreenplay,
  removeShot, renderPlan, updateShot,
} from '../lib/film.mjs';

const SCRIPT = `FADE IN:

INT. ROOFTOP - NIGHT

The city hums below. BLUE waits at the edge.

SHOT wide - the rooftop, city behind

ALICE
(quiet)
You came.

BOB
I always do.

SHOT close-up - Alice, wind in the wires

A drone rises behind them.

CUT TO:

EXT. STREET - DAWN

Bob walks away.`;

test('a screenplay becomes scenes, shots and dialogue', () => {
  const parsed = parseScreenplay(SCRIPT);
  assert.equal(parsed.scenes.length, 2);
  assert.equal(parsed.scenes[0].heading, 'INT. ROOFTOP - NIGHT');
  assert.deepEqual(parsed.characters, ['ALICE', 'BOB']);
  assert.equal(parsed.shots.length, 4);

  const opening = parsed.shots[0];
  assert.equal(opening.scene, 'S1');
  assert.match(opening.action, /BLUE waits at the edge/);

  const wide = parsed.shots.find(shot => shot.framing.startsWith('wide'));
  assert.equal(wide.scene, 'S1');
  assert.equal(wide.dialogue.length, 2);
  assert.equal(wide.dialogue[0].character, 'ALICE');
  assert.equal(wide.dialogue[0].line, 'You came.');
  assert.deepEqual(wide.dialogue[0].parentheticals, ['quiet']);
  assert.equal(wide.dialogue[1].character, 'BOB');

  const closeUp = parsed.shots.find(shot => shot.framing.startsWith('close-up'));
  assert.match(closeUp.action, /drone rises/);

  const street = parsed.shots.filter(shot => shot.scene === 'S2');
  assert.equal(street.length, 1);
  assert.match(street[0].action, /Bob walks away/);
});

test('a film plan holds shots, cast, captions and a render plan', () => {
  const film = newFilm({title: 'Rooftop', fps: 24, width: 1920, height: 1080});
  addCast(film, {name: 'ALICE', figure_type_id: 1, style_notes: 'red scarf'});
  addCast(film, {name: 'BOB', figure_type_id: 2});
  addShot(film, {
    id: 'SH1', scene: 'S1', title: 'wide', start_frame: 0, duration_frames: 48,
    framing: 'wide', camera: {type: 'pan', dx: 120}, action: 'They meet at the edge.',
    dialogue: [{character: 'ALICE', line: 'You came.'}],
    sound: 'city hum, low synth',
  });
  addShot(film, {id: 'SH2', scene: 'S1', title: 'close-up', start_frame: 48, duration_frames: 36, dialogue: []});
  assert.equal(film.shots.length, 2);
  assert.equal(updateShot(film, 'SH2', {status: 'done'}).status, 'done');

  addCaption(film, {text: 'You came.', start_frame: 12, end_frame: 36});
  const srt = captionsToSrt(film.captions, {fps: 24});
  assert.match(srt, /^1\n00:00:00,500 --> 00:00:01,500\nYou came\.$/m);

  const plan = renderPlan(film);
  assert.equal(plan.total_frames, 84);
  assert.equal(plan.shots[0].output, 'rooftop-sh1.mp4');
  assert.equal(plan.captions, 'rooftop.srt');

  const report = continuityCheck(film);
  assert.equal(report.ok, true);
  assert.deepEqual(report.warnings, []);
  assert.equal(removeShot(film, 'SH2').id, 'SH2');
});

test('continuity names what a production assistant would catch', () => {
  const film = newFilm({title: 'Messy', fps: 24});
  addCast(film, {name: 'ALICE'});
  addShot(film, {
    id: 'SH1', start_frame: 0, duration_frames: 24,
    dialogue: [
      {character: 'BOB', line: 'This line runs on and on and on and never seems to stop at all'},
    ],
  });
  addShot(film, {id: 'SH2', start_frame: 12, duration_frames: 0});
  const report = continuityCheck(film);
  assert.equal(report.ok, false);
  assert.match(report.problems.join('\n'), /SH2 has no duration/);
  assert.match(report.problems.join('\n'), /SH1 and SH2 overlap/);
  assert.match(report.warnings.join('\n'), /BOB speaks but is not in the cast/);
  assert.match(report.warnings.join('\n'), /dialogue for BOB/);
});

test('shots need ids that are not already taken', () => {
  const film = newFilm();
  addShot(film, {id: 'SH1'});
  assert.throws(() => addShot(film, {id: 'SH1'}), /already in the plan/);
  assert.throws(() => updateShot(film, 'SH9', {}), /No shot SH9/);
  assert.throws(() => addCast(film, {figure_type_id: 1}), /needs a name/);
  assert.throws(() => addCaption(film, {start_frame: 0, end_frame: 4}), /needs text/);
});
