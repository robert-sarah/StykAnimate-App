/**
 * Conform and retiming: take a film mastered at one frame rate to another, and slow
 * a shot down without breaking it.
 *
 * Broadcasters and platforms want specific rates (25 fps PAL, 30 fps NTSC,
 * 23.976 for cinema-ish delivery), and a story sometimes wants a moment in slow
 * motion. Conforming multiplies every frame number in the plan by the exact rate
 * ratio and rounds once, at the end, so nothing drifts across a long film. Retiming
 * a project stretches its keyframes' tick durations by the same ratio.
 */

/** The exact ratio and the rounding story of moving `from` fps to `to` fps. */
export function conformRatio(fromFps, toFps) {
  const from = Number(fromFps), to = Number(toFps);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from <= 0 || to <= 0) {
    throw new Error('Frame rates must be positive numbers.');
  }
  return {
    from_fps: from,
    to_fps: to,
    ratio: to / from,
    note: from === to ? 'already at the target rate' : `every frame number × ${to}/${from}, rounded once`,
  };
}

const scaled = (frame, ratio) => Math.round(Number(frame ?? 0) * ratio);

/**
 * The film plan conformed to a new frame rate: shots, captions and sound cues move
 * together, and the delivery settings follow. The plan is returned; nothing is
 * changed until it is saved.
 */
export function conformFilm(film, {fps, from_fps = null} = {}) {
  const source = from_fps ?? film.fps ?? 24;
  const {ratio} = conformRatio(source, fps);
  const conformed = structuredClone(film);
  conformed.fps = fps;
  if (conformed.render) {
    conformed.render.fps = fps;
    if (conformed.render.width && conformed.render.height) {
      // The canvas does not change shape when the rate changes.
      conformed.render.width = film.render.width;
      conformed.render.height = film.render.height;
    }
  }
  for (const shot of conformed.shots ?? []) {
    shot.start_frame = scaled(shot.start_frame, ratio);
    shot.duration_frames = scaled(shot.duration_frames, ratio);
    for (const line of shot.dialogue ?? []) {
      if (line.at_frame !== undefined) line.at_frame = scaled(line.at_frame, ratio);
    }
  }
  for (const caption of conformed.captions ?? []) {
    caption.start_frame = scaled(caption.start_frame, ratio);
    caption.end_frame = scaled(caption.end_frame, ratio);
    caption.start_seconds = caption.start_frame / fps;
    caption.end_seconds = caption.end_frame / fps;
  }
  for (const cue of conformed.cues ?? []) {
    cue.start_frame = scaled(cue.start_frame, ratio);
    cue.end_frame = scaled(cue.end_frame, ratio);
  }
  return {film: conformed, ratio, from_fps: source, to_fps: fps};
}

/**
 * A shot in slow motion (speed < 1) or fast motion (speed > 1): the plan numbers
 * and the note of what changes inside the project. Retiming the project itself is
 * `retimeDocument` (`mcp/lib/document.mjs` work on tick durations).
 */
export function speedPlan(shot, {speed, fps = 24} = {}) {
  if (!Number.isFinite(speed) || speed <= 0) throw new Error('Speed must be a positive number (0.5 is half speed).');
  const frames = Math.round((shot.duration_frames ?? 0) / speed);
  return {
    shot: shot.id,
    speed,
    from_frames: shot.duration_frames ?? 0,
    to_frames: frames,
    to_seconds: Math.round((frames / (fps || 24)) * 100) / 100,
    kind: speed < 1 ? 'slow motion' : speed > 1 ? 'fast motion' : 'unchanged',
    note: speed < 1
      ? 'Slow motion wants inbetweens: re-run the motion with more frames, or keyframe_interpolate the gap.'
      : speed > 1
        ? 'Fast motion can drop frames: remove keyframes or shorten their ticks.'
        : 'Nothing changes.',
  };
}

/**
 * Stretch or compress a project's timing: every keyframe's tick duration is scaled
 * by `speed` (2 = twice as long = half speed). The last keyframe keeps at least one
 * tick, as the timeline requires.
 */
export function retimeDocument(document, {speed} = {}) {
  if (!Number.isFinite(speed) || speed <= 0) throw new Error('Speed must be a positive number.');
  const frames = document.keyframes ?? [];
  let before = 0, after = 0;
  frames.forEach((frame, index) => {
    const raw = Math.max(1, Math.round((Number(frame.duration_raw ?? 1)) / speed));
    before += Number(frame.duration_raw ?? 1);
    frame.duration_raw = index === frames.length - 1 ? Math.max(1, raw) : raw;
    after += frame.duration_raw;
  });
  if (typeof document.total_output_frames === 'number') {
    document.total_output_frames = Math.round(document.total_output_frames / speed);
  }
  if (typeof document.duration_seconds === 'number') {
    document.duration_seconds = document.duration_seconds / speed;
  }
  return {speed, ticks_before: before, ticks_after: after, keyframes: frames.length};
}
