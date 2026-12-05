/**
 * The film production layer: screenplay, storyboard, shots, cast, captions and the
 * render plan around a project.
 *
 * A film plan lives next to a project as `<project>.film.json` (see `docs/MCP.md`).
 * It never goes inside the project file: the app keeps unknown fields intact, but a
 * sidecar is what a director keeps beside the edit, it diffs cleanly in git, and it
 * keeps the film's paperwork out of the animation data.
 *
 * The screenplay parser is Fountain-like (scene headings, character cues, dialogue,
 * parentheticals, transitions) and also reads a plain-text shot list. Nothing here is
 * fancy: it is a production tool, and its output is a shot list a person can edit.
 */

export const FILM_VERSION = 1;

export function newFilm({title = 'Untitled film', fps = 24, width = 1920, height = 1080} = {}) {
  return {
    version: FILM_VERSION,
    title,
    fps,
    canvas: {width, height},
    screenplay: {raw: '', scenes: []},
    cast: [],
    shots: [],
    captions: [],
    render: {width, height, fps, format: 'mp4', loudness_lufs: -14},
  };
}

/** Parse a screenplay or shot list into scenes, shots and dialogue. */
export function parseScreenplay(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const scenes = [];
  const shots = [];
  let scene = null, shot = null, speaker = null;
  const sceneHeading = /^(INT\.|EXT\.|INT\/EXT\.|I\/E\.)\s*(.*)$/i;
  const transition = /^(CUT TO:|DISSOLVE TO:|FADE IN:|FADE OUT\.|SMASH CUT TO:|MATCH CUT TO:)$/i;
  const shotHeading = /^(SHOT|CAMERA|ANGLE)\b[\s:—-]+(.*)$/i;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      speaker = null;
      continue;
    }
    const heading = sceneHeading.exec(line);
    if (heading) {
      scene = {
        id: `S${scenes.length + 1}`,
        heading: line,
        location: heading[2].trim(),
        time_of_day: (heading[2].split(' - ').at(-1) ?? '').trim(),
        shots: [],
      };
      scenes.push(scene);
      speaker = null;
      continue;
    }
    const shotHeading_ = shotHeading.exec(line);
    if (shotHeading_) {
      shot = {
        id: `SH${shots.length + 1}`,
        scene: scene?.id ?? null,
        title: shotHeading_[2].trim() || line,
        framing: shotHeading_[1].toUpperCase() === 'SHOT' ? shotHeading_[2].trim() : line,
        action: '',
        dialogue: [],
        sound: '',
      };
      shots.push(shot);
      scene?.shots.push(shot.id);
      speaker = null;
      continue;
    }
    if (transition.test(line)) {
      shot = null;
      speaker = null;
      continue;
    }
    if (/^\(.*\)$/.test(line) && speaker && shot) {
      shot.dialogue.at(-1)?.parentheticals?.push(line.slice(1, -1));
      continue;
    }
    // A character cue: a short mostly-uppercase name on its own line.
    if (!speaker && /^[A-Z][A-Z0-9 .'\-]{0,32}$/.test(line) && !sceneHeading.test(line)) {
      speaker = line;
      if (!shot) {
        shot = {
          id: `SH${shots.length + 1}`,
          scene: scene?.id ?? null,
          title: `${speaker} speaks`,
          framing: '',
          action: '',
          dialogue: [],
          sound: '',
        };
        shots.push(shot);
        scene?.shots.push(shot.id);
      }
      shot.dialogue.push({character: speaker, line: '', parentheticals: []});
      continue;
    }
    if (speaker && shot?.dialogue.length) {
      const entry = shot.dialogue.at(-1);
      entry.line = entry.line ? `${entry.line} ${line}` : line;
      continue;
    }
    if (!shot) {
      // Action under a scene heading with no shot line yet opens the scene's first shot.
      shot = {
        id: `SH${shots.length + 1}`,
        scene: scene?.id ?? null,
        title: 'action',
        framing: '',
        action: '',
        dialogue: [],
        sound: '',
      };
      shots.push(shot);
      scene?.shots.push(shot.id);
    }
    shot.action = shot.action ? `${shot.action} ${line}` : line;
  }
  return {
    raw: String(text ?? ''),
    scenes,
    shots,
    characters: [...new Set(shots.flatMap(shot => shot.dialogue.map(line => line.character)))],
  };
}

/** A new shot row, appended to the plan. */
export function addShot(film, shot = {}) {
  const id = shot.id ?? `SH${film.shots.length + 1}`;
  if (film.shots.some(existing => existing.id === id)) throw new Error(`A shot called ${id} is already in the plan.`);
  const row = {
    id,
    scene: shot.scene ?? null,
    title: shot.title ?? id,
    start_frame: shot.start_frame ?? 0,
    duration_frames: shot.duration_frames ?? 0,
    framing: shot.framing ?? 'wide',
    camera: shot.camera ?? {type: 'static'},
    action: shot.action ?? '',
    dialogue: shot.dialogue ?? [],
    sound: shot.sound ?? '',
    project: shot.project ?? null,
    status: shot.status ?? 'todo',
  };
  film.shots.push(row);
  return row;
}

export function updateShot(film, id, patch) {
  const shot = film.shots.find(candidate => candidate.id === id);
  if (!shot) throw new Error(`No shot ${id} in the plan.`);
  const locked = new Set(['id']);
  for (const [key, value] of Object.entries(patch)) {
    if (!locked.has(key)) shot[key] = value;
  }
  return shot;
}

export function removeShot(film, id) {
  const at = film.shots.findIndex(candidate => candidate.id === id);
  if (at < 0) throw new Error(`No shot ${id} in the plan.`);
  const [removed] = film.shots.splice(at, 1);
  return removed;
}

/** Cast: which figure plays which character, with the style notes a shot checks. */
export function addCast(film, member = {}) {
  const name = member.name ?? member.character;
  if (!name) throw new Error('A cast member needs a name.');
  if (film.cast.some(existing => existing.name === name)) throw new Error(`${name} is already in the cast.`);
  const row = {
    name,
    figure_type_id: member.figure_type_id ?? null,
    figure_file: member.figure_file ?? null,
    style_notes: member.style_notes ?? '',
    color: member.color ?? null,
  };
  film.cast.push(row);
  return row;
}

/**
 * What a production assistant would catch before rendering: overlapping or missing
 * shot ranges, dialogue from someone not in the cast, shots with no duration, and
 * dialogue longer than its shot allows at the film fps.
 */
export function continuityCheck(film) {
  const problems = [];
  const warnings = [];
  const cast = new Set(film.cast.map(member => member.name));
  const sorted = [...film.shots].sort((a, b) => (a.start_frame ?? 0) - (b.start_frame ?? 0));
  for (const shot of sorted) {
    if (!shot.duration_frames || shot.duration_frames <= 0) {
      problems.push(`shot ${shot.id} has no duration`);
    }
    if (shot.start_frame === undefined || shot.start_frame < 0) {
      problems.push(`shot ${shot.id} has no start frame`);
    }
    for (const line of shot.dialogue ?? []) {
      if (cast.size && !cast.has(line.character)) {
        warnings.push(`shot ${shot.id}: ${line.character} speaks but is not in the cast`);
      }
      const seconds = (String(line.line).split(/\s+/).filter(Boolean).length / 2.5);
      const allowed = (shot.duration_frames ?? 0) / (film.fps || 24);
      if (allowed && seconds > allowed) {
        warnings.push(`shot ${shot.id}: the dialogue for ${line.character} needs about ${seconds.toFixed(1)}s but the shot lasts ${allowed.toFixed(1)}s`);
      }
    }
  }
  for (let i = 1; i < sorted.length; i++) {
    const previous = sorted[i - 1], current = sorted[i];
    const previousEnd = (previous.start_frame ?? 0) + (previous.duration_frames ?? 0);
    if ((current.start_frame ?? 0) < previousEnd) {
      problems.push(`shots ${previous.id} and ${current.id} overlap`);
    } else if ((current.start_frame ?? 0) > previousEnd) {
      warnings.push(`gap of ${current.start_frame - previousEnd} frames between ${previous.id} and ${current.id}`);
    }
  }
  return {ok: problems.length === 0, problems, warnings};
}

/** Subtitles as SubRip text, the format every player and platform accepts. */
export function captionsToSrt(captions, {fps = 24} = {}) {
  const pad = (n, width) => String(n).padStart(width, '0');
  const timestamp = (frame) => {
    const totalMs = Math.round((frame / (fps || 24)) * 1000);
    const hours = Math.floor(totalMs / 3600000);
    const minutes = Math.floor((totalMs % 3600000) / 60000);
    const seconds = Math.floor((totalMs % 60000) / 1000);
    const ms = totalMs % 1000;
    return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)},${pad(ms, 3)}`;
  };
  return captions
    .map((caption, index) => {
      const start = caption.start_frame ?? Math.round((caption.start_seconds ?? 0) * (fps || 24));
      const end = caption.end_frame ?? Math.round((caption.end_seconds ?? 0) * (fps || 24));
      return `${index + 1}\n${timestamp(start)} --> ${timestamp(end)}\n${caption.text}`;
    })
    .join('\n\n');
}

export function addCaption(film, caption = {}) {
  const row = {
    id: caption.id ?? `C${film.captions.length + 1}`,
    start_frame: caption.start_frame ?? null,
    end_frame: caption.end_frame ?? null,
    start_seconds: caption.start_seconds ?? null,
    end_seconds: caption.end_seconds ?? null,
    text: caption.text ?? '',
  };
  if (!row.text) throw new Error('A caption needs text.');
  film.captions.push(row);
  return row;
}

/**
 * The render plan: one entry per shot, with the output name, the frame range in the
 * shot's project and the delivery settings. A batch renderer (the app's export sheet,
 * or `styk-cli`) can run this list overnight.
 */
export function renderPlan(film) {
  const {width, height, fps, format, loudness_lufs: loudness} = film.render ?? {};
  return {
    film: film.title,
    delivery: {width, height, fps, format, loudness_lufs: loudness},
    total_frames: film.shots.reduce((sum, shot) => sum + (shot.duration_frames ?? 0), 0),
    shots: film.shots.map(shot => ({
      id: shot.id,
      title: shot.title,
      project: shot.project ?? null,
      start_frame: shot.start_frame ?? 0,
      duration_frames: shot.duration_frames ?? 0,
      output: `${slug(film.title)}-${slug(shot.id)}.${format ?? 'mp4'}`,
      status: shot.status ?? 'todo',
    })),
    captions: `${slug(film.title)}.srt`,
  };
}

export function slug(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'film';
}
