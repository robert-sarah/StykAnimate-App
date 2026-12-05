/**
 * The motion library: procedural animation presets that turn one held pose into a
 * performance — walk, run, idle, jump, punch, kick, wave, nod, fall and a fight
 * combo — with professional timing and easing.
 *
 * A preset works on *roles* (torso, head, arms, legs) and produces per-frame angle
 * deltas over the figure's base pose. Roles are read from the figure's segment tree
 * (`rigRoles`), or assigned by hand once and kept in the film plan's cast entry.
 * Unmapped roles are simply not animated, so the same preset works on a simple
 * three-segment figure and on a full ten-joint rig.
 *
 * Cycles (walk, run, idle, wave) are sinusoidal and seamless over their frame count.
 * One-shot actions (jump, punch, kick, fall) are staged: anticipation, action,
 * follow-through — the timing a real animator uses.
 */

export const PRESETS = ['walk', 'run', 'idle', 'jump', 'punch', 'kick', 'wave', 'nod', 'shake_head', 'fall', 'fight_combo'];

/** How long one cycle of a preset lasts, in frames at 24 fps. */
export const PRESET_FRAMES = {
  walk: 16,
  run: 10,
  idle: 48,
  jump: 18,
  punch: 10,
  kick: 12,
  wave: 24,
  nod: 12,
  shake_head: 14,
  fall: 20,
  fight_combo: 28,
};

/**
 * Guess role assignments from a figure type's segment tree: the root segment is the
 * torso, its first child the head, and the remaining branches are arms then legs,
 * left before right. Returns `{role: segment_index}`; roles it cannot find are left
 * out. Override with an explicit `rig` map when a figure is built differently.
 */
export function rigRoles(figureType) {
  const segments = figureType?.segments ?? [];
  const children = new Map();
  segments.forEach((segment, index) => {
    const list = children.get(segment.parent_id) ?? [];
    list.push(index);
    children.set(segment.parent_id, list);
  });
  const rootIndex = segments.findIndex(segment => !segment.parent_id);
  const roles = {};
  if (rootIndex < 0) return roles;
  roles.torso = rootIndex;
  const branches = children.get(segments[rootIndex].segment_id) ?? [];
  // Depth-first order: with three branches or more the first is the head chain and
  // the rest are limbs; with two they are the arms. A figure built differently gets
  // an explicit rig instead of a guess.
  const limbChains = branches.map(index => {
    const chain = [index];
    let cursor = index;
    while (children.has(segments[cursor].segment_id)) {
      cursor = children.get(segments[cursor].segment_id)[0];
      chain.push(cursor);
    }
    return chain;
  });
  const [headChain, ...limbs] = limbChains.length >= 3 ? limbChains : [null, ...limbChains];
  if (headChain) roles.head = headChain[0];
  const names = ['arm_l', 'arm_r', 'leg_l', 'leg_r'];
  limbs.slice(0, 4).forEach((chain, i) => {
    const name = names[i];
    if (name.startsWith('arm')) {
      roles[name] = chain[0];
      if (chain[1] !== undefined) roles[`fore${name}`] = chain[1];
    } else {
      roles[name] = chain[0];
      if (chain[1] !== undefined) roles[`shin${name.slice(3)}`] = chain[1];
    }
  });
  return roles;
}

const TAU = Math.PI * 2;

/**
 * One preset as `count` frames of `{angles: {role: delta}, root_dx, root_dy,
 * root_scale, rotate}`. `count` is the cycle length for a cycle, the whole action for
 * a one-shot. `strength` scales every angle and travel; `stride` scales travel only.
 */
export function motionFrames(preset, {count = null, strength = 1, stride = 1} = {}) {
  if (!PRESETS.includes(preset)) {
    throw new Error(`Unknown motion preset: ${preset}. Choose one of ${PRESETS.join(', ')}.`);
  }
  const frames = count ?? PRESET_FRAMES[preset];
  const at = i => i / frames; // phase 0..1 across the animation
  const out = [];
  for (let i = 0; i < frames; i++) {
    const t = at(i);
    const frame = {angles: {}, root_dx: 0, root_dy: 0, root_scale: 1, rotate: 0};
    const set = (role, value) => {
      frame.angles[role] = value * strength;
    };
    if (preset === 'walk' || preset === 'run') {
      const swing = preset === 'run' ? 1.05 : 0.75;
      const lift = preset === 'run' ? 0.55 : 0.3;
      const phase = t * TAU;
      set('leg_l', Math.sin(phase) * swing);
      set('leg_r', Math.sin(phase + Math.PI) * swing);
      set('shin_l', Math.max(0, Math.sin(phase - Math.PI / 2)) * lift + (preset === 'run' ? 0.7 : 0.25));
      set('shin_r', Math.max(0, Math.sin(phase - Math.PI * 1.5)) * lift + (preset === 'run' ? 0.7 : 0.25));
      set('arm_l', Math.sin(phase + Math.PI) * swing * 0.8);
      set('arm_r', Math.sin(phase) * swing * 0.8);
      set('forearm_l', -0.45 - Math.max(0, Math.sin(phase)) * 0.35);
      set('forearm_r', -0.45 - Math.max(0, Math.sin(phase + Math.PI)) * 0.35);
      set('torso', preset === 'run' ? -0.18 : -0.05);
      frame.root_dy = (Math.abs(Math.sin(phase)) * -2.5 - 1.2) * (preset === 'run' ? 1.8 : 1);
      frame.root_dx = (preset === 'run' ? 4.2 : 2.2) * stride;
    } else if (preset === 'idle') {
      const breath = Math.sin(t * TAU);
      set('torso', breath * 0.02);
      set('head', -breath * 0.03);
      set('arm_l', breath * 0.035);
      set('arm_r', -breath * 0.035);
      frame.root_dy = breath * 0.8;
    } else if (preset === 'jump') {
      // Stages: anticipation (0-30%), push (30-45%), air (45-75%), land (75-100%).
      const stage = (a, b, from, to) => (t <= a ? from : t >= b ? to : from + ((to - from) * (t - a)) / (b - a));
      const crouch = stage(0, 0.3, 0, 0.55);
      const push = stage(0.3, 0.45, 0.55, -0.25);
      const air = stage(0.45, 0.75, -0.25, -0.05);
      const land = stage(0.75, 1, -0.05, 0.5);
      const bend = t <= 0.3 ? crouch : t <= 0.45 ? push : t <= 0.75 ? air : land;
      set('leg_l', bend * 0.9);
      set('leg_r', bend * 0.9);
      set('shin_l', -bend * 1.1);
      set('shin_r', -bend * 1.1);
      set('arm_l', -bend * 1.2);
      set('arm_r', -bend * 1.2);
      const height = t <= 0.3 ? bend * 14 : t <= 0.75 ? -Math.sin(((t - 0.3) / 0.45) * Math.PI) * 46 : -bend * 6;
      frame.root_dy = height;
      frame.root_dx = 3 * stride * Math.min(1, Math.max(0, (t - 0.3) / 0.7));
    } else if (preset === 'punch' || preset === 'kick') {
      const stages = preset === 'punch'
        ? [[0, 0.35, 0, -0.5], [0.35, 0.5, -0.5, 1.25], [0.5, 1, 1.25, 0.15]]
        : [[0, 0.35, 0, -0.35], [0.35, 0.55, -0.35, 1.05], [0.55, 1, 1.05, 0.1]];
      let value = 0;
      for (const [a, b, from, to] of stages) {
        if (t >= a && t <= b) value = from + ((to - from) * (t - a)) / (b - a);
      }
      if (preset === 'punch') {
        set('arm_r', value * 1.15);
        set('forearm_r', value * 0.65);
        set('arm_l', -value * 0.35);
        set('torso', -value * 0.22);
      } else {
        set('leg_r', value * 1.2);
        set('shin_r', Math.max(0, value) * 0.35);
        set('leg_l', -value * 0.12);
        set('torso', value * 0.28);
        set('arm_l', -value * 0.55);
        set('arm_r', value * 0.5);
      }
      frame.root_dx = value * 2.4 * stride;
    } else if (preset === 'wave') {
      const swing = Math.sin(t * TAU * 2);
      set('arm_l', -2.35 + swing * 0.18);
      set('forearm_l', -0.5 + swing * 0.42);
      set('head', swing * 0.05);
    } else if (preset === 'nod') {
      const nod = Math.sin(Math.min(1, t * 1.5) * Math.PI);
      set('head', nod * 0.55);
      set('torso', nod * 0.08);
    } else if (preset === 'shake_head') {
      const shake = Math.sin(t * TAU * 1.5) * Math.sin(Math.min(1, t * 1.4) * Math.PI);
      set('head', shake * 0.42);
    } else if (preset === 'fall') {
      // Tip over, land, settle: rotation carries the whole figure.
      const tip = t < 0.6 ? (t / 0.6) ** 1.7 : 1;
      const settle = t < 0.6 ? 0 : Math.sin(((t - 0.6) / 0.4) * Math.PI) * 0.12;
      frame.rotate = (Math.PI / 2) * tip - settle;
      set('arm_l', tip * 1.1);
      set('arm_r', tip * 0.9);
      set('leg_l', tip * 0.35);
      set('leg_r', tip * 0.25);
      frame.root_dy = -Math.sin(tip * Math.PI * 0.5) * 12;
    } else if (preset === 'fight_combo') {
      // Two punches and a kick across the whole action.
      const hit = (center, width, power) => {
        const d = (t - center) / width;
        return Math.abs(d) >= 1 ? 0 : Math.cos((d * Math.PI) / 2) ** 2 * power;
      };
      const jab = hit(0.22, 0.12, 1), cross = hit(0.5, 0.12, 1.15), kick = hit(0.78, 0.14, 1.3);
      set('arm_r', jab * 1.1 - cross * 0.25);
      set('forearm_r', jab * 0.6 + cross * 1.1);
      set('arm_l', cross * 1.0 - jab * 0.3);
      set('forearm_l', cross * 0.55);
      set('leg_r', kick * 1.15);
      set('shin_r', kick * 0.35);
      set('torso', -jab * 0.16 - cross * 0.2 + kick * 0.26);
      frame.root_dx = (jab * 1.6 + cross * 2 + kick * 2.6) * stride;
    }
    out.push(frame);
  }
  return out;
}

/**
 * Apply a preset to one figure instance starting at a keyframe: it inserts the
 * preset's frames as keyframes (the first one posing the figure at frame 0 of the
 * motion) and returns the keyframes it made. `rig` overrides the guessed roles.
 */
export function applyMotion(document, {uniqueId, keyframeIndex, preset, count = null, strength = 1, stride = 1, rig = null, ease = 'linear'}, helpers) {
  const {getPose, setPose, insertKeyframe} = helpers;
  const figureType = (document.figure_types ?? []).find(type => {
    const frame = document.keyframes[keyframeIndex];
    return (frame?.objects ?? []).some(object => object.unique_id === uniqueId && object.figure_type_id === type.figure_type_id);
  });
  if (!figureType) throw new Error(`Figure ${uniqueId} is not in keyframe ${keyframeIndex}.`);
  const roles = rig ?? rigRoles(figureType);
  const base = getPose(document, uniqueId, keyframeIndex);
  const frames = motionFrames(preset, {count, strength, stride});
  const indexes = [];
  let at = keyframeIndex;
  // Root travel is a step per frame (the figure accumulates it as it moves);
  // root_dy is an offset from the base pose (a bob, a jump height, a fall dip).
  let travelledX = 0;
  for (const [step, frame] of frames.entries()) {
    if (step > 0) at = insertKeyframe(document, at, {copyFrom: at, duration_raw: 1}) ;
    travelledX += frame.root_dx;
    const angles = [...base.angles];
    for (const [role, delta] of Object.entries(frame.angles)) {
      const segment = roles[role];
      if (segment === undefined || segment >= angles.length) continue;
      angles[segment] = (base.angles[segment] ?? 0) + delta;
    }
    setPose(document, uniqueId, at, {
      root_x: base.root_x + travelledX,
      root_y: base.root_y + frame.root_dy,
      scale: (base.scale ?? 1) * frame.root_scale,
      angles,
    });
    indexes.push(at);
  }
  return {preset, rig: roles, keyframes: indexes, frames: frames.length, ease};
}
