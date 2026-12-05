/**
 * Sound design paperwork: the cue sheet, the ADR (dialogue recording) sheet and the
 * loudness plan a mix is built from.
 *
 * Sound itself is edited in the app's audio timeline (`docs/AUDIO.md`). What a
 * production needs beside it is the *plan*: which music, effect, voice and ambience
 * cue plays in which shot, at what level, and what has to be recorded. This module
 * is that plan: cues live in the film sidecar, sheets export as text or CSV, and a
 * mix engineer or an AI can work from them directly.
 */

export const CUE_TYPES = ['music', 'sfx', 'vo', 'ambience'];

const pad = (n, width) => String(n).padStart(width, '0');

/** Frames as a timecode `HH:MM:SS:FF` at the film's fps. */
export function timecode(frame, fps = 24) {
  const f = Math.max(0, Math.round(frame));
  const framesPerSecond = fps || 24;
  const hours = Math.floor(f / (framesPerSecond * 3600));
  const minutes = Math.floor((f % (framesPerSecond * 3600)) / (framesPerSecond * 60));
  const seconds = Math.floor((f % (framesPerSecond * 60)) / framesPerSecond);
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)}:${pad(f % framesPerSecond, 2)}`;
}

/** Add one sound cue to the film plan. A cue that names a shot takes the shot's range. */
export function addCue(film, cue = {}) {
  const type = cue.type ?? 'sfx';
  if (!CUE_TYPES.includes(type)) {
    throw new Error(`Unknown cue type: ${type}. Choose one of ${CUE_TYPES.join(', ')}.`);
  }
  if (!cue.name) throw new Error('A sound cue needs a name.');
  const shot = cue.shot_id ? (film.shots ?? []).find(candidate => candidate.id === cue.shot_id) : null;
  if (cue.shot_id && !shot) throw new Error(`No shot ${cue.shot_id} in the plan.`);
  const start = cue.start_frame ?? shot?.start_frame ?? 0;
  const end = cue.end_frame ?? (shot ? (shot.start_frame ?? 0) + (shot.duration_frames ?? 0) : start);
  const row = {
    id: cue.id ?? `A${(film.cues?.length ?? 0) + 1}`,
    type,
    name: cue.name,
    shot_id: cue.shot_id ?? null,
    start_frame: start,
    end_frame: end,
    gain_db: cue.gain_db ?? (type === 'music' ? -12 : type === 'ambience' ? -18 : 0),
    notes: cue.notes ?? '',
  };
  if (end <= start) throw new Error('A sound cue ends before it starts.');
  film.cues = film.cues ?? [];
  film.cues.push(row);
  return row;
}

export function removeCue(film, id) {
  const at = (film.cues ?? []).findIndex(candidate => candidate.id === id);
  if (at < 0) throw new Error(`No sound cue ${id} in the plan.`);
  const [removed] = film.cues.splice(at, 1);
  return removed;
}

/** The mix cue sheet in shooting order: timecode, type, level, source and notes. */
export function cueSheet(film) {
  const fps = film.fps || 24;
  const cues = [...(film.cues ?? [])].sort((a, b) => a.start_frame - b.start_frame || a.id.localeCompare(b.id));
  const lines = [
    `${film.title ?? 'Film'} — sound cue sheet`,
    `${cues.length} cues at ${fps} fps (timecode HH:MM:SS:FF)`,
    '',
  ];
  for (const cue of cues) {
    lines.push(`${cue.id}  ${timecode(cue.start_frame, fps)}–${timecode(cue.end_frame, fps)}  [${cue.type.toUpperCase()}]  ${cue.name}`);
    lines.push(`    ${cue.gain_db} dB${cue.shot_id ? `  shot ${cue.shot_id}` : ''}${cue.notes ? `  ${cue.notes}` : ''}`);
  }
  if (!cues.length) lines.push('(no cues yet — add them with sound_cue_add)');
  return lines.join('\n');
}

/** The same sheet as CSV, for a spreadsheet or a DAW's field list. */
export function cueSheetCsv(film) {
  const fps = film.fps || 24;
  const rows = [['id', 'type', 'name', 'shot', 'start_frame', 'end_frame', 'start_tc', 'end_tc', 'gain_db', 'notes']];
  for (const cue of [...(film.cues ?? [])].sort((a, b) => a.start_frame - b.start_frame)) {
    rows.push([
      cue.id, cue.type, cue.name, cue.shot_id ?? '', cue.start_frame, cue.end_frame,
      timecode(cue.start_frame, fps), timecode(cue.end_frame, fps), cue.gain_db, cue.notes,
    ]);
  }
  const quote = cell => {
    const text = String(cell ?? '');
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return rows.map(row => row.map(quote).join(',')).join('\n');
}

/**
 * The ADR sheet: every line of dialogue with where it belongs, how long it runs and
 * what the voice actor is recording it for. This is the list a booth session works
 * from, and the reference the lip sync keys against.
 */
export function adrSheet(film) {
  const fps = film.fps || 24;
  const lines = [
    `${film.title ?? 'Film'} — dialogue recording sheet`,
    `Voice: 150 words a minute — each line is listed with its shot and its frame range.`,
    '',
  ];
  let index = 0;
  for (const shot of [...(film.shots ?? [])].sort((a, b) => (a.start_frame ?? 0) - (b.start_frame ?? 0))) {
    for (const entry of shot.dialogue ?? []) {
      index += 1;
      const words = String(entry.line ?? '').split(/\s+/).filter(Boolean).length;
      const seconds = Math.round((words / 2.5) * 10) / 10;
      lines.push(`CUE ${pad(index, 3)}  shot ${shot.id ?? '?'}  ${entry.character ?? '?'}`);
      lines.push(`        "${entry.line ?? ''}"`);
      lines.push(`        ~${seconds}s${entry.at_frame !== undefined ? `  at frame ${entry.at_frame}` : ''}  take: ____`);
    }
  }
  if (!index) lines.push('(no dialogue yet)');
  return lines.join('\n');
}

/**
 * The loudness plan: the delivery target and the level relationship between voice,
 * music and ambience that keeps dialogue intelligible.
 */
export function loudnessPlan(film) {
  const target = film.render?.loudness_lufs ?? -14;
  return {
    target_lufs: target,
    true_peak_dbtp: -1,
    dialogue: {role: 'vo', target_lufs: target, note: 'voice sits at the target; it carries the story'},
    music: {role: 'music', gain_db: -12, note: 'bed under dialogue; duck to -18 dB while someone speaks'},
    ambience: {role: 'ambience', gain_db: -18, note: 'always under everything; it sets the room'},
    sfx: {role: 'sfx', gain_db: 0, note: 'peaks may touch -3 dBTP for hits; keep tails clear of dialogue'},
    rules: [
      'Dialogue is never below the music bed.',
      'A hit may spike; a sustained sound may not.',
      'Silence is part of the mix: leave air before a title card and after a punchline.',
    ],
  };
}
