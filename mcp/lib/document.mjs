/**
 * Headless access to the stored document model: the JSON a `.styk` project carries.
 *
 * The engine owns the document when the app is open (`docs/engine/editing.md`); this
 * layer works on a project *file* and keeps the same invariants the editor keeps:
 * ids stay unique, angles are finite float32 values, a pose's arrays match its figure
 * type's segment count, and unknown fields are never deleted. It reads several
 * document versions (the `keyframes`/`objects`/`figure_types` shape, with `_styk`
 * extensions) and does not interpret fields it does not know.
 *
 * Frame positions here are *keyframe indices* with the native tick timeline the
 * interface computes in `src/pivot/read-view.mjs`: each keyframe lasts its
 * `duration_raw` ticks (the last one lasts at least one), and the film tools work in
 * those ticks or in seconds at the document fps.
 */
import {ContainerError} from './container.mjs';

const finite = (value, label) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ContainerError(`${label} must be a finite number.`);
  }
  if (!Number.isFinite(Math.fround(value))) {
    throw new ContainerError(`${label} exceeds the native float32 range.`);
  }
};

const integer = (value, min, max, label) => {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ContainerError(`${label} must be an integer between ${min} and ${max}.`);
  }
};

/** The shortest turn from angle `a` to angle `b`, in radians (same as the interface). */
export const shortestTurn = (a, b) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a));

export function requireDocument(document) {
  if (!document || typeof document !== 'object' || !Array.isArray(document.keyframes)) {
    throw new ContainerError('This file has no animation timeline (no keyframes).');
  }
  return document;
}

export function sceneInfo(document) {
  return {
    name: document._styk?.name ?? null,
    version: document.version ?? null,
    width: document.canvas_width ?? null,
    height: document.canvas_height ?? null,
    fps: document.fps ?? null,
    auto_easing: document.auto_easing ?? null,
    backgrounds: (document.backgrounds ?? []).length,
    keyframes: (document.keyframes ?? []).length,
    figure_types: (document.figure_types ?? []).length,
    layers: listLayers(document).length,
    audio: listAudio(document).length,
    duration_ticks: timeline(document).reduce((sum, entry) => sum + entry.count, 0),
    duration_seconds: document.duration_seconds ?? null,
    total_output_frames: document.total_output_frames ?? null,
    extensions: Object.keys(document._styk ?? {}),
  };
}

/** The stored keyframe timeline: `[{index, start, count, ...}]` in native ticks. */
export function timeline(document) {
  const frames = document.keyframes ?? [];
  let tick = 0;
  return frames.map((frame, index) => {
    const raw = Number(frame.duration_raw ?? 1);
    const count = Math.max(0, raw) || 0;
    const entry = {
      index,
      start: tick,
      count: index === frames.length - 1 ? Math.max(1, count) : count,
      camera: frame.camera ?? null,
      objects: (frame.objects ?? []).length,
      hidden: Boolean(frame.hidden),
    };
    tick += entry.count;
    return entry;
  });
}

/** The keyframe index holding tick `tick`, and the tick that keyframe starts at. */
export function keyframeAtTick(document, tick) {
  const entries = timeline(document);
  for (let i = entries.length - 1; i >= 0; i--) {
    if (tick >= entries[i].start) return entries[i];
  }
  return entries[0] ?? null;
}

export function listLayers(document) {
  const layers = document._styk?.layers ?? document._styk?.layerSheet?.layers ?? [];
  return Array.isArray(layers) ? layers.map((layer, index) => ({index, ...layer})) : [];
}

export function listAudio(document) {
  const audio = document._styk?.audio ?? {};
  const tracks = audio.tracks ?? (Array.isArray(audio) ? audio : []);
  return Array.isArray(tracks) ? tracks.map((track, index) => ({index, ...track})) : [];
}

export function listFigures(document) {
  return (document.figure_types ?? []).map(type => ({
    figure_type_id: type.figure_type_id,
    name: type.name ?? `Figure ${type.figure_type_id}`,
    segment_count: type.segment_count ?? (type.segments ?? []).length,
    primitives: [...new Set((type.segments ?? []).map(segment => segment.segment_type ?? segment.segment_kind ?? 'segment'))],
    polyfills: (type.polyfills ?? []).length,
    image_assets: (type.image_assets ?? []).length,
    text_assets: (type.text_assets ?? []).length,
  }));
}

/** Every figure instance placed in the film: one row per unique object id. */
export function listObjects(document) {
  const byId = new Map();
  for (const [index, frame] of (document.keyframes ?? []).entries()) {
    for (const object of frame.objects ?? []) {
      const row = byId.get(object.unique_id) ?? {
        unique_id: object.unique_id,
        figure_type_id: object.figure_type_id,
        first_keyframe: index,
        last_keyframe: index,
        keyframes: 0,
      };
      row.last_keyframe = index;
      row.keyframes += 1;
      byId.set(object.unique_id, row);
    }
  }
  return [...byId.values()].sort((a, b) => a.unique_id - b.unique_id);
}

export function figureTypeOf(document, figureTypeId) {
  const type = (document.figure_types ?? []).find(candidate => candidate.figure_type_id === figureTypeId);
  if (!type) throw new ContainerError(`No figure type ${figureTypeId} in this document.`);
  return type;
}

function objectAt(frame, uniqueId) {
  const object = (frame.objects ?? []).find(candidate => candidate.unique_id === uniqueId);
  if (!object) throw new ContainerError(`No figure ${uniqueId} in keyframe ${frame._index ?? '?'}.`);
  return object;
}

export function getPose(document, uniqueId, keyframeIndex) {
  requireDocument(document);
  const frame = document.keyframes[keyframeIndex];
  if (!frame) throw new ContainerError(`No keyframe ${keyframeIndex} in this document.`);
  const object = objectAt({...frame, _index: keyframeIndex}, uniqueId);
  return {
    unique_id: object.unique_id,
    figure_type_id: object.figure_type_id,
    keyframe: keyframeIndex,
    root_x: object.root_x ?? 0,
    root_y: object.root_y ?? 0,
    scale: object.scale ?? 1,
    angles: [...(object.angles ?? [])],
    lengths: [...(object.lengths ?? [])],
    bends: [...(object.bends ?? [])],
    transparency: object.transparency ?? 0,
    opacity: object.opacity ?? 1,
    join: object.join ?? null,
  };
}

/**
 * Set pose values on a figure instance in one keyframe. Only the keys present are
 * changed; every value is validated the way `src/pivot/model.mjs` validates a pose.
 */
export function setPose(document, uniqueId, keyframeIndex, pose) {
  requireDocument(document);
  const frame = document.keyframes[keyframeIndex];
  if (!frame) throw new ContainerError(`No keyframe ${keyframeIndex} in this document.`);
  const object = objectAt({...frame, _index: keyframeIndex}, uniqueId);
  const type = figureTypeOf(document, object.figure_type_id);
  const segments = type.segments ?? [];
  const checkArray = (name, values, limit) => {
    if (!Array.isArray(values)) throw new ContainerError(`${name} must be an array of numbers.`);
    if (values.length > limit) {
      throw new ContainerError(`${name} has ${values.length} values but the figure has ${limit} segments.`);
    }
    values.forEach((value, i) => finite(value, `${name}[${i}]`));
    return [...values];
  };
  for (const [key, value] of Object.entries(pose)) {
    if (key === 'root_x' || key === 'root_y' || key === 'scale' || key === 'transparency' || key === 'opacity') {
      finite(value, key);
      object[key] = value;
    } else if (key === 'angles') object.angles = checkArray('angles', value, segments.length);
    else if (key === 'lengths') object.lengths = checkArray('lengths', value, segments.length);
    else if (key === 'bends') object.bends = checkArray('bends', value, segments.length);
    else if (key === 'visible') object.visible = Boolean(value);
    else throw new ContainerError(`Unknown pose field: ${key}.`);
  }
  return getPose(document, uniqueId, keyframeIndex);
}

export function getCamera(document, keyframeIndex) {
  requireDocument(document);
  const frame = document.keyframes[keyframeIndex];
  if (!frame) throw new ContainerError(`No keyframe ${keyframeIndex} in this document.`);
  const camera = frame.camera ?? {};
  return {
    is_default: camera.is_default ?? true,
    x: camera.x ?? 0,
    y: camera.y ?? 0,
    scale: camera.scale ?? 1,
    angle_rad: camera.angle_rad ?? 0,
  };
}

export function setCamera(document, keyframeIndex, camera) {
  requireDocument(document);
  const frame = document.keyframes[keyframeIndex];
  if (!frame) throw new ContainerError(`No keyframe ${keyframeIndex} in this document.`);
  const next = {...getCamera(document, keyframeIndex)};
  for (const key of ['x', 'y', 'scale', 'angle_rad']) {
    if (camera[key] !== undefined) {
      finite(camera[key], `camera.${key}`);
      next[key] = camera[key];
      next.is_default = false;
    }
  }
  if (camera.is_default === true) {
    frame.camera = {is_default: true, x: 0, y: 0, scale: 1, angle_rad: 0};
    return getCamera(document, keyframeIndex);
  }
  if (camera.is_default === false) next.is_default = false;
  frame.camera = next;
  return getCamera(document, keyframeIndex);
}

/** The `_styk` identity of a keyframe, kept fresh when a keyframe is cloned. */
function cloneFrameIdentity(source, index) {
  const copy = structuredClone(source);
  if (copy._styk && typeof copy._styk.frameId === 'string') {
    copy._styk.frameId = `styk-mcp-${index}-${Date.now().toString(36)}`;
  }
  return copy;
}

/**
 * Insert a keyframe after `afterIndex` (`-1` appends at the end). With `copyFrom` the
 * new keyframe starts as a copy of that keyframe; without it, it starts as a copy of
 * the keyframe it follows.
 */
export function insertKeyframe(document, afterIndex, {copyFrom = afterIndex, duration_raw = 1} = {}) {
  requireDocument(document);
  integer(duration_raw, 1, 1 << 24, 'duration_raw');
  const frames = document.keyframes;
  const source = frames[copyFrom === -1 ? frames.length - 1 : copyFrom];
  if (!source) throw new ContainerError(`No keyframe ${copyFrom} to copy from.`);
  const position = afterIndex === -1 ? frames.length : afterIndex + 1;
  const clone = cloneFrameIdentity(source, position);
  clone.duration_raw = duration_raw;
  frames.splice(position, 0, clone);
  return position;
}

export function deleteKeyframe(document, index) {
  requireDocument(document);
  if (document.keyframes.length <= 1) throw new ContainerError('A film keeps at least one keyframe.');
  if (!document.keyframes[index]) throw new ContainerError(`No keyframe ${index} in this document.`);
  const [removed] = document.keyframes.splice(index, 1);
  return {index, objects: (removed.objects ?? []).length};
}

/** Objects that exist in a keyframe, keyed by `unique_id`. */
function objectMap(frame) {
  const map = new Map();
  for (const object of frame.objects ?? []) map.set(object.unique_id, object);
  return map;
}

/**
 * Fill `count` inbetween keyframes between `fromIndex` and `toIndex` (which must exist
 * and be `count + 1` apart once the inbetweens are in place). Poses, camera and the
 * root positions move with the shortest turn for angles and linearly for everything
 * else, on `ease` (`linear`, `ease-in`, `ease-out`, `ease-in-out`).
 */
export function interpolateBetween(document, fromIndex, toIndex, count, {ease = 'ease-in-out'} = {}) {
  requireDocument(document);
  integer(count, 1, 1000, 'count');
  const frames = document.keyframes;
  if (!frames[fromIndex] || !frames[toIndex]) throw new ContainerError('Both keyframes must exist.');
  if (toIndex !== fromIndex + 1) throw new ContainerError('Inbetweens fill the gap between two neighbouring keyframes.');
  const easing = {
    linear: t => t,
    'ease-in': t => t * t,
    'ease-out': t => 1 - (1 - t) * (1 - t),
    'ease-in-out': t => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t)),
  }[ease];
  if (!easing) throw new ContainerError(`Unknown easing: ${ease}.`);
  const from = frames[fromIndex], to = frames[toIndex];
  const fromCamera = getCamera(document, fromIndex), toCamera = getCamera(document, toIndex);
  const inserted = [];
  for (let step = 1; step <= count; step++) {
    const t = easing(step / (count + 1));
    const frame = cloneFrameIdentity(from, fromIndex + step);
    frame.duration_raw = 1;
    const toObjects = objectMap(to);
    for (const object of frame.objects ?? []) {
      const target = toObjects.get(object.unique_id);
      if (!target) continue;
      const mix = (a, b) => (a ?? 0) + ((b ?? a ?? 0) - (a ?? 0)) * t;
      object.root_x = mix(object.root_x, target.root_x);
      object.root_y = mix(object.root_y, target.root_y);
      object.scale = mix(object.scale ?? 1, target.scale ?? 1);
      object.opacity = mix(object.opacity ?? 1, target.opacity ?? 1);
      object.transparency = mix(object.transparency ?? 0, target.transparency ?? 0);
      object.angles = (object.angles ?? []).map((angle, i) => {
        const targetAngle = target.angles?.[i];
        return targetAngle === undefined ? angle : angle + (shortestTurn(angle, targetAngle) - angle) * t;
      });
      object.lengths = (object.lengths ?? []).map((length, i) => mix(length, target.lengths?.[i]));
      object.bends = (object.bends ?? []).map((bend, i) => mix(bend, target.bends?.[i]));
    }
    frame.camera = {
      is_default: fromCamera.is_default && toCamera.is_default,
      x: fromCamera.x + (toCamera.x - fromCamera.x) * t,
      y: fromCamera.y + (toCamera.y - fromCamera.y) * t,
      scale: fromCamera.scale + (toCamera.scale - fromCamera.scale) * t,
      angle_rad: fromCamera.angle_rad + (shortestTurn(fromCamera.angle_rad, toCamera.angle_rad) - fromCamera.angle_rad) * t,
    };
    frames.splice(fromIndex + step, 0, frame);
    inserted.push(fromIndex + step);
  }
  return {inserted, easing: ease};
}

/**
 * Apply a camera move across a range of keyframes: `pan`, `zoom`, `dolly`, `shake` or
 * `static`, over ticks. Each keyframe in range gets a camera value on the move's curve.
 */
export function applyCameraMove(document, move, {fromTick = 0, toTick = null} = {}) {
  requireDocument(document);
  const entries = timeline(document);
  const end = toTick ?? entries.at(-1)?.start ?? 0;
  const start = fromTick;
  const span = end - start;
  if (span <= 0) throw new ContainerError('The camera move needs a frame range of at least one tick.');
  const kind = move.type ?? 'pan';
  const strength = move.strength ?? 1;
  for (const entry of entries) {
    if (entry.start < start) continue;
    if (entry.start > end) break;
    const t = (entry.start - start) / span;
    const camera = getCamera(document, entry.index);
    const next = {...camera, is_default: false};
    if (kind === 'pan') {
      next.x = camera.x + (move.dx ?? 0) * strength * t;
      next.y = camera.y + (move.dy ?? 0) * strength * t;
    } else if (kind === 'zoom') {
      next.scale = camera.scale * (1 + (move.amount ?? 0.2) * strength * t);
    } else if (kind === 'dolly') {
      next.scale = camera.scale * (1 + (move.amount ?? 0.2) * strength * (1 - t));
      next.x = camera.x + (move.dx ?? 0) * strength * t;
    } else if (kind === 'shake') {
      const decay = 1 - t;
      const phase = entry.start * (move.frequency ?? 1.7);
      next.x = camera.x + Math.sin(phase) * (move.amplitude ?? 6) * strength * decay;
      next.y = camera.y + Math.cos(phase * 1.3) * (move.amplitude ?? 6) * strength * decay;
      next.angle_rad = camera.angle_rad + Math.sin(phase * 0.7) * (move.roll ?? 0.01) * strength * decay;
    } else if (kind === 'static') {
      // Leaves the camera as it is.
    } else {
      throw new ContainerError(`Unknown camera move: ${kind}.`);
    }
    setCamera(document, entry.index, next);
  }
  return {type: kind, from_tick: start, to_tick: end};
}

/** Cheap structural checks a person would want before rendering. */
export function validateDocument(document) {
  requireDocument(document);
  const problems = [];
  const typeIds = new Set();
  for (const type of document.figure_types ?? []) {
    if (typeIds.has(type.figure_type_id)) problems.push(`figure type ${type.figure_type_id} is defined twice`);
    typeIds.add(type.figure_type_id);
  }
  const seenIds = new Map();
  (document.keyframes ?? []).forEach((frame, index) => {
    if (!Array.isArray(frame.objects)) problems.push(`keyframe ${index} has no objects list`);
    for (const object of frame.objects ?? []) {
      if (!Number.isInteger(object.unique_id)) problems.push(`keyframe ${index} holds an object without an id`);
      if (seenIds.has(object.unique_id) && seenIds.get(object.unique_id) === index) {
        problems.push(`figure ${object.unique_id} appears twice in keyframe ${index}`);
      }
      seenIds.set(object.unique_id, index);
      if (!typeIds.has(object.figure_type_id)) {
        problems.push(`keyframe ${index} uses unknown figure type ${object.figure_type_id}`);
      }
    }
  });
  return {ok: problems.length === 0, problems};
}
