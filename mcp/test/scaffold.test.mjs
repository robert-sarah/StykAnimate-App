import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BEATS, scaffoldFilm} from '../lib/scaffold.mjs';
import {queueChecklist, queueScript, renderQueue} from '../lib/renderqueue.mjs';
import {continuityCheck} from '../lib/film.mjs';
import {decodeContainer, encodeContainer} from '../lib/container.mjs';
import {getPose, timeline} from '../lib/document.mjs';

test('a scaffold is a complete, animatable short film', () => {
  const {film, documents, frames} = scaffoldFilm({
    title: 'Rooftop',
    fps: 24,
    castNames: ['ALICE', 'BOB'],
    beats: ['arrival', 'meeting', 'confrontation'],
    titleCardFrames: 48,
    creditsSeconds: 2,
  });

  // The plan: title card, three beats, credits; cast, captions and cues throughout.
  assert.equal(film.cast.map(member => member.name).join(','), 'ALICE,BOB');
  assert.equal(film.shots.length, 5);
  assert.equal(film.shots[0].id, 'SH0');
  assert.match(film.shots[0].action, /Title card/);
  assert.equal(film.shots.at(-1).title, 'End credits');
  assert.ok(frames > 0 && film.shots.reduce((sum, shot) => sum + shot.duration_frames, 0) <= frames);

  // Shot frame ranges run without gaps or overlaps.
  for (let i = 1; i < film.shots.length - 1; i++) {
    const previous = film.shots[i - 1];
    assert.equal(film.shots[i].start_frame, previous.start_frame + previous.duration_frames);
  }

  // Dialogue is filled with the cast's names and captioned.
  const meeting = film.shots.find(shot => shot.title === 'The meeting');
  assert.equal(meeting.dialogue[0].character, 'ALICE');
  assert.equal(meeting.dialogue[1].character, 'BOB');
  assert.ok(film.captions.some(caption => caption.text === 'You came.'));
  assert.ok(film.cues.some(cue => cue.type === 'music' && cue.name === 'Main theme'));
  assert.ok(film.cues.some(cue => cue.type === 'vo'));
  assert.ok(film.cues.some(cue => cue.type === 'ambience'));

  // The paperwork a production checks holds.
  assert.equal(continuityCheck(film).ok, true);

  // Every beat carries a generated project with its motion keyed in.
  assert.equal(documents.size, 3);
  const arrival = documents.get('SH1');
  assert.equal(arrival.canvas_width, 1920);
  assert.ok(timeline(arrival).length >= 16, 'the walk is keyed into the project');
  const walked = getPose(arrival, 1, timeline(arrival).length - 1);
  const start = getPose(arrival, 1, 0);
  assert.ok(walked.root_x > start.root_x, 'the arrival figure walks into the frame');
  const confrontation = documents.get('SH3');
  assert.ok(timeline(confrontation).length >= 10, 'the punch is keyed into the project');

  // Generated projects are real files the app reads.
  const bytes = encodeContainer(arrival, 'styk');
  assert.deepEqual(decodeContainer(bytes).document, arrival);

  assert.throws(() => scaffoldFilm({beats: ['sword fight']}), /Unknown beat/);
  assert.ok(Object.keys(BEATS).includes('resolution'));
});

test('the render queue turns the plan into export calls', () => {
  const {film} = scaffoldFilm({title: 'Rooftop', beats: ['arrival', 'fall'], titleCardFrames: 24, creditsSeconds: 1});
  const queue = renderQueue(film);
  assert.equal(queue.totals.shots, 4);
  // The beat shots carry generated projects; the title card and credits do not yet.
  assert.equal(queue.totals.renderable, 2);
  assert.equal(queue.totals.needs_project, 2);
  assert.equal(queue.entries[0].status, 'needs-project');
  assert.equal(queue.entries[1].status, 'todo');
  assert.match(queue.entries[1].ticks, /^\d+-\d+$/);
  assert.equal(queue.entries[1].size, '1920x1080');

  const script = queueScript(queue, {stykPath: 'target/release/styk', cpu: true, verify: 2});
  assert.match(script, /^#!\/bin\/sh/);
  assert.match(script, /"\$STYK" export "SH1\.styk" "\d+-\d+" "render\/rooftop\/sh1" --size 1920x1080 --cpu --verify 2/);
  assert.match(script, /SKIP SH0: no project file yet/);
  assert.match(script, /set -e/);

  const checklist = queueChecklist(film, queue);
  assert.equal(checklist.ready, false);
  assert.match(checklist.notes.join('\n'), /SH0 has no project file/);
  assert.match(checklist.notes.join('\n'), /SH3 has no project file/);
});

test('the checklist passes for a finished film', () => {
  const {film} = scaffoldFilm({beats: ['arrival'], titleCardFrames: 24, creditsSeconds: 1});
  for (const shot of film.shots) shot.project = `${shot.id}.styk`;
  const queue = renderQueue(film);
  const checklist = queueChecklist(film, queue);
  assert.equal(checklist.ready, true, checklist.notes.join('\n'));
  assert.equal(checklist.renderable_shots, film.shots.length);
});
