/**
 * Cinematography and transitions: the camera language of a film, as moves that can
 * be laid on a project's keyframes and transitions that can be planned or keyed.
 *
 * The moves here are the ones a director names on a storyboard (push in, crane,
 * whip pan, handheld, dutch, dolly zoom). They are computed per keyframe and written
 * through the same camera values the editor reads (`mcp/lib/document.mjs`). Transitions
 * are what a cut is made of: a fade is keyed in the file through the figures' opacity;
 * a dissolve or a whip is planned, because it happens between two shots in the edit.
 */

export const CINEMA_MOVES = ['push_in', 'pull_back', 'crane_up', 'crane_down', 'whip_pan', 'handheld', 'dutch_roll', 'dolly_zoom'];

export const TRANSITIONS = ['cut', 'fade_black', 'fade_white', 'dissolve', 'whip'];

const easeInOut = t => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));
const easeOut = t => 1 - (1 - t) * (1 - t);
const easeIn = t => t * t;

/**
 * One cinema move as camera deltas over its range: `[{at, x, y, scale, angle_rad}]`
 * with `at` in 0..1 of the move. `strength` scales the whole gesture.
 */
export function cinematicCameraFrames(name, {count = 24, strength = 1} = {}) {
  if (!CINEMA_MOVES.includes(name)) {
    throw new Error(`Unknown cinema move: ${name}. Choose one of ${CINEMA_MOVES.join(', ')}.`);
  }
  const frames = [];
  for (let i = 0; i < count; i++) {
    const at = count === 1 ? 1 : i / (count - 1);
    const camera = {at, x: 0, y: 0, scale: 1, angle_rad: 0};
    if (name === 'push_in') camera.scale = 1 + 0.35 * easeInOut(at) * strength;
    else if (name === 'pull_back') camera.scale = 1 + 0.35 * (1 - easeInOut(at)) * strength;
    else if (name === 'crane_up') {
      camera.y = -140 * easeInOut(at) * strength;
      camera.scale = 1 + 0.12 * at * strength;
    } else if (name === 'crane_down') {
      camera.y = 140 * easeInOut(at) * strength;
      camera.scale = 1 + 0.12 * (1 - at) * strength;
    } else if (name === 'whip_pan') {
      // Fast sweep that settles: the blur lives in the first third.
      camera.x = 520 * easeOut(Math.min(1, at * 1.35)) * strength;
      camera.angle_rad = Math.sin(Math.min(1, at * 1.35) * Math.PI) * 0.035 * strength;
    } else if (name === 'handheld') {
      const drift = Math.sin(at * Math.PI * 3.1) * 6 + Math.sin(at * Math.PI * 7.7) * 2.5;
      const rise = Math.cos(at * Math.PI * 4.3) * 5;
      camera.x = drift * strength;
      camera.y = rise * strength;
      camera.angle_rad = Math.sin(at * Math.PI * 2.3) * 0.012 * strength;
      camera.scale = 1 + Math.sin(at * Math.PI * 1.7) * 0.015 * strength;
    } else if (name === 'dutch_roll') {
      camera.angle_rad = (easeInOut(at) - 0.5) * 0.24 * strength;
      camera.scale = 1 + 0.06 * easeIn(at) * strength;
    } else if (name === 'dolly_zoom') {
      // The subject holds size while the world stretches: scale in, pan against it.
      camera.scale = 1 + 0.5 * easeInOut(at) * strength;
      camera.x = -120 * easeInOut(at) * strength;
      camera.angle_rad = 0.02 * at * strength;
    }
    frames.push(camera);
  }
  return frames;
}

/**
 * Lay a cinema move across the keyframes in a tick range. The first keyframe of the
 * range takes the move's opening camera, the last one its closing camera.
 */
export function applyCinematicCamera(document, name, {fromTick = 0, toTick = null, strength = 1} = {}, helpers) {
  const {timeline, getCamera, setCamera} = helpers;
  const entries = timeline(document);
  const end = toTick ?? (entries.at(-1)?.start ?? 0);
  const inRange = entries.filter(entry => entry.start >= fromTick && entry.start <= end);
  if (!inRange.length) throw new Error('No keyframe in that tick range.');
  const frames = cinematicCameraFrames(name, {count: inRange.length, strength});
  inRange.forEach((entry, index) => {
    const camera = getCamera(document, entry.index);
    const move = frames[index];
    setCamera(document, entry.index, {
      x: camera.x + move.x,
      y: camera.y + move.y,
      scale: camera.scale * move.scale,
      angle_rad: camera.angle_rad + move.angle_rad,
      is_default: false,
    });
  });
  return {move: name, keyframes: inRange.map(entry => entry.index), strength};
}

/**
 * What a transition is, in frames: how long it runs and what happens in the edit.
 * A fade is keyed in the file; a dissolve or a whip happens between two shots, so the
 * plan names what the editor does.
 */
export function transitionPlan(type, {fps = 24, frames = null} = {}) {
  if (!TRANSITIONS.includes(type)) {
    throw new Error(`Unknown transition: ${type}. Choose one of ${TRANSITIONS.join(', ')}.`);
  }
  const length = frames ?? (type === 'cut' ? 0 : Math.round((fps || 24) * 0.5));
  const plans = {
    cut: {runs_frames: 0, keyed_in_project: false, edit: 'The new shot simply starts. Most of a film is cuts.'},
    fade_black: {
      runs_frames: length,
      keyed_in_project: true,
      edit: `Figure opacity ramps to 0 over ${length} frames at the tail, and from 0 over ${length} frames at the head (apply_transition).`,
    },
    fade_white: {
      runs_frames: length,
      keyed_in_project: true,
      edit: `Same ramp as fade_black, on a white background key (apply_transition with color: white).`,
    },
    dissolve: {
      runs_frames: length,
      keyed_in_project: false,
      edit: `The outgoing shot and the incoming shot overlap ${length} frames on two layers; the top layer fades 1 to 0. Keep it for the passage of time.`,
    },
    whip: {
      runs_frames: length,
      keyed_in_project: false,
      edit: `A whip pan smears the cut: end the outgoing shot mid-sweep (whip_pan) and open the incoming shot already in motion, settling in ${length} frames.`,
    },
  };
  return {type, fps: fps ?? 24, ...plans[type]};
}

/**
 * Key a fade at the head, the tail or both ends of the project: every figure's
 * opacity ramps across `frames` keyframes. `color` is a note for the background key
 * the fade happens against (black by default).
 */
export function applyTransition(document, type, {frames = 12, color = 'black', where = 'both'} = {}, helpers) {
  const plan = transitionPlan(type, {fps: document.fps, frames});
  if (!plan.keyed_in_project) {
    return {type, keyed: false, plan: plan.edit};
  }
  const {insertKeyframe, setPose} = helpers;
  const result = {type, keyed: true, color, frames, plan: plan.edit};
  if (where === 'in' || where === 'both') result.fade_in = headRamp(document, frames, helpers);
  if (where === 'out' || where === 'both') result.fade_out = tailRamp(document, frames, helpers);
  return result;
}

/** Ramp every figure from 0 to 1 across the first `frames` keyframes. */
function headRamp(document, frames, helpers) {
  const {insertKeyframe, setPose} = helpers;
  const indexes = [];
  for (let step = 0; step < frames; step++) {
    const at = insertKeyframe(document, -1, {copyFrom: 0, duration_raw: 1});
    // The copy is appended; move it to the head so the ramp leads the film.
    const [fresh] = document.keyframes.splice(at, 1);
    document.keyframes.unshift(fresh);
  }
  for (let i = 0; i < frames; i++) {
    const opacity = (i + 1) / (frames + 1);
    for (const object of document.keyframes[i].objects ?? []) {
      setPose(document, object.unique_id, i, {opacity});
    }
    indexes.push(i);
  }
  return indexes;
}

/** Ramp every figure from 1 to 0 across the last `frames` keyframes. */
function tailRamp(document, frames, helpers) {
  const {insertKeyframe, setPose} = helpers;
  const indexes = [];
  let at = document.keyframes.length - 1;
  for (let step = 1; step <= frames; step++) {
    at = insertKeyframe(document, at, {copyFrom: document.keyframes.length - 1, duration_raw: 1});
    const opacity = 1 - step / (frames + 1);
    for (const object of document.keyframes[at].objects ?? []) {
      setPose(document, object.unique_id, at, {opacity});
    }
    indexes.push(at);
  }
  return indexes;
}
