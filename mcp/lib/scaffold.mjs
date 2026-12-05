/**
 * Film scaffolding: generate a complete, animatable short film in one call —
 * title card, story beats with staged motion, dialogue beats with captions, sound
 * cues, credits, and a ready-to-open project file per shot.
 *
 * This is the pipeline the film tools compose when nobody wants to call them one by
 * one: a scaffold is a *first cut*, every part of it a person or an AI then refines
 * with the same tools that made it. Beats are the units of silent-film storytelling
 * (arrival, meeting, confrontation, fall, resolution), and each one brings its own
 * staging, camera, motion preset and sound.
 */

import {newProjectDocument, STICKMAN_RIG} from './assembly.mjs';
import {applyMotion} from './motion.mjs';
import {addCaption, addCast, addShot, newFilm} from './film.mjs';
import {addCue} from './sound.mjs';
import {titleCard, titleCaptions} from './titles.mjs';
import {getPose, insertKeyframe, setPose} from './document.mjs';

const HELPERS = {getPose, setPose, insertKeyframe};

/** The story beats a scaffold composes from, with their staging and timing. */
export const BEATS = {
  arrival: {
    title: 'Arrival',
    framing: 'wide',
    camera: {type: 'pan', dx: 80},
    action: '{A} walks into the frame and stops at the mark.',
    sound: 'footsteps, distant traffic',
    duration_frames: 96,
    motion: {preset: 'walk', count: 16, figure: 1},
    lines: [{character: 'A', line: 'This is the place.'}],
  },
  meeting: {
    title: 'The meeting',
    framing: 'two-shot',
    camera: {type: 'static'},
    action: '{A} and {B} face each other. A beat of silence before anyone speaks.',
    sound: 'room tone, a clock somewhere',
    duration_frames: 84,
    motion: {preset: 'idle', count: 24, figure: 1},
    lines: [
      {character: 'A', line: 'You came.'},
      {character: 'B', line: 'I always do.'},
    ],
  },
  confrontation: {
    title: 'Confrontation',
    framing: 'medium',
    camera: {type: 'shake', amplitude: 5},
    action: '{B} throws the first punch. {A} barely gets out of the way.',
    sound: 'whoosh, impact',
    duration_frames: 72,
    motion: {preset: 'punch', count: 10, figure: 2},
    lines: [{character: 'A', line: 'You should not have come.'}],
  },
  chase: {
    title: 'The chase',
    framing: 'wide',
    camera: {type: 'pan', dx: 220},
    action: '{A} runs. {B} follows, gaining.',
    sound: 'fast footsteps, breathing',
    duration_frames: 120,
    motion: {preset: 'run', count: 20, figure: 1},
    lines: [],
  },
  fall: {
    title: 'The fall',
    framing: 'close-up',
    camera: {type: 'zoom', amount: 0.25},
    action: '{B} goes down and does not get up. The frame holds.',
    sound: 'impact, then nothing',
    duration_frames: 84,
    motion: {preset: 'fall', count: 20, figure: 2},
    lines: [{character: 'B', line: 'It was never about you.'}],
  },
  resolution: {
    title: 'Resolution',
    framing: 'wide',
    camera: {type: 'dolly', amount: 0.15},
    action: '{A} stands alone. The light changes. End of the story.',
    sound: 'music swells, wind',
    duration_frames: 96,
    motion: {preset: 'nod', count: 12, figure: 1},
    lines: [{character: 'A', line: 'It is over.'}],
  },
};

/**
 * A complete short film: the plan (cast, shots, captions, cues) and one generated
 * project document per shot, with the beat's motion already keyed in.
 */
export function scaffoldFilm({
  title = 'Untitled short',
  fps = 24,
  canvas = {width: 1920, height: 1080},
  castNames = ['A', 'B'],
  beats = ['arrival', 'meeting', 'confrontation', 'fall', 'resolution'],
  titleCardFrames = 96,
  creditsSeconds = 3,
} = {}) {
  const names = castNames.length ? castNames : ['A', 'B'];
  const film = newFilm({title, fps, width: canvas.width, height: canvas.height});
  const documents = new Map();

  names.forEach((name, index) => addCast(film, {name, figure_type_id: index + 1, color: index ? 'red' : 'blue'}));

  let cursor = 0;
  // Title card shot.
  const card = titleCard({title, subtitle: 'a stickman film', canvas, fps, hold_frames: titleCardFrames});
  addShot(film, {
    id: 'SH0', scene: 'S0', title: 'Title card', start_frame: cursor, duration_frames: card.timing.total_frames,
    framing: 'title', camera: {type: 'static'}, action: `Title card: ${title}`, dialogue: [], sound: 'music enters',
    status: 'todo',
  });
  const titleCaptionsList = titleCaptions(card, {start_frame: cursor, fps});
  for (const caption of titleCaptionsList) addCaption(film, caption);
  addCue(film, {type: 'music', name: 'Main theme', shot_id: 'SH0', notes: 'enters under the title, settles by the first shot'});
  cursor += card.timing.total_frames;

  // Story beats.
  beats.forEach((beatName, index) => {
    const beat = BEATS[beatName];
    if (!beat) throw new Error(`Unknown beat: ${beatName}. Choose from ${Object.keys(BEATS).join(', ')}.`);
    const shotId = `SH${index + 1}`;
    const fill = text => text
      .replace(/\{A\}/g, names[0])
      .replace(/\{B\}/g, names[1] ?? names[0]);
    const dialogue = beat.lines.map(line => ({
      character: line.character === 'A' ? names[0] : names[1] ?? names[0],
      line: fill(line.line),
    }));
    const shot = addShot(film, {
      id: shotId,
      scene: `S${index + 1}`,
      title: beat.title,
      start_frame: cursor,
      duration_frames: beat.duration_frames,
      framing: beat.framing,
      camera: beat.camera,
      action: fill(beat.action),
      dialogue,
      sound: beat.sound,
      status: 'todo',
    });

    // The project for this shot, with the beat's motion keyed in.
    const document = newProjectDocument({
      title: `${title} — ${shotId}`,
      canvas,
      fps,
      cast: film.cast,
      hold_ticks: beat.duration_frames,
    });
    const motion = beat.motion;
    if (motion) {
      applyMotion(
        document,
        {
          uniqueId: motion.figure,
          keyframeIndex: 0,
          preset: motion.preset,
          count: motion.count,
          rig: STICKMAN_RIG,
        },
        HELPERS,
      );
    }
    documents.set(shotId, document);
    shot.project = `${shotId}.styk`;

    // Captions and sound for the beat.
    let lineStart = cursor + Math.round(fps * 0.5);
    for (const line of dialogue) {
      const words = String(line.line).split(/\s+/).filter(Boolean).length;
      const lineFrames = Math.max(12, Math.round((words / 2.5) * fps));
      addCaption(film, {
        text: line.line,
        start_frame: lineStart,
        end_frame: lineStart + lineFrames,
      });
      addCue(film, {type: 'vo', name: `${line.character}: ${line.line.slice(0, 24)}`, shot_id: shotId, start_frame: lineStart, end_frame: lineStart + lineFrames});
      lineStart += lineFrames + Math.round(fps * 0.3);
    }
    addCue(film, {type: 'ambience', name: beat.sound.split(',')[0], shot_id: shotId});
    cursor += beat.duration_frames;
  });

  // Credits.
  addShot(film, {
    id: `SH${beats.length + 1}`, scene: `S${beats.length + 1}`, title: 'End credits',
    start_frame: cursor, duration_frames: Math.round(creditsSeconds * fps * 3),
    framing: 'credits', camera: {type: 'static'}, action: 'End credits.', dialogue: [], sound: 'music out',
    status: 'todo',
  });
  addCue(film, {type: 'music', name: 'End theme', shot_id: `SH${beats.length + 1}`, notes: 'plays out under the credits'});

  return {film, documents, frames: cursor + Math.round(creditsSeconds * fps * 3)};
}
