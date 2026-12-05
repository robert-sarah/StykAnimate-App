/**
 * Visual continuity: the checks a script supervisor runs between shots.
 *
 * A film is shot per shot, in different project files, over days. Things drift: a
 * figure is recoloured in one shot, the canvas changes, a shot runs longer than its
 * project. This module compares every shot's project against the film plan and the
 * other shots, and names what would cut badly.
 */

const asMap = documents => (documents instanceof Map ? documents : new Map(Object.entries(documents ?? {})));

/**
 * Compare the film plan against the projects of its shots. `documents` maps a shot
 * id to its open project document. Problems are things a viewer would notice;
 * warnings are things a director wants to know.
 */
export function visualConsistency(film, documents) {
  const docs = asMap(documents);
  const problems = [];
  const warnings = [];
  const delivery = film.render ?? {};
  const expectedWidth = delivery.width ?? film.canvas?.width ?? null;
  const expectedHeight = delivery.height ?? film.canvas?.height ?? null;
  const expectedFps = delivery.fps ?? film.fps ?? null;
  const castSize = (film.cast ?? []).length;
  const figureColours = new Map(); // figure_type_id -> the colour seen first
  const figureNames = new Map();

  for (const shot of film.shots ?? []) {
    const document = docs.get(shot.id);
    if (!document) {
      if (shot.project) warnings.push(`shot ${shot.id}: project ${shot.project} is named but not open here`);
      continue;
    }
    if (expectedWidth && document.canvas_width !== expectedWidth) {
      problems.push(`shot ${shot.id}: canvas is ${document.canvas_width}×${document.canvas_height} but the delivery is ${expectedWidth}×${expectedHeight}`);
    } else if (expectedHeight && document.canvas_height !== expectedHeight) {
      problems.push(`shot ${shot.id}: canvas height is ${document.canvas_height}, the delivery wants ${expectedHeight}`);
    }
    if (expectedFps && document.fps !== expectedFps) {
      problems.push(`shot ${shot.id}: project runs at ${document.fps} fps, the film at ${expectedFps}`);
    }

    const projectTicks = (document.keyframes ?? []).reduce((sum, frame) => sum + Math.max(0, Number(frame.duration_raw ?? 1)), 0);
    const shotTicks = shot.duration_frames ?? 0;
    if (shotTicks && Math.abs(projectTicks - shotTicks) > 1) {
      warnings.push(`shot ${shot.id}: the project holds ${projectTicks} ticks but the plan gives it ${shotTicks}`);
    }

    const figures = document.figure_types ?? [];
    if (castSize && figures.length !== castSize) {
      warnings.push(`shot ${shot.id}: ${figures.length} figures for a cast of ${castSize}`);
    }
    for (const type of figures) {
      const colour = type.segments?.[0]?.color_rgb ?? null;
      const seen = figureColours.get(type.figure_type_id);
      if (seen && colour && (seen[0] !== colour[0] || seen[1] !== colour[1] || seen[2] !== colour[2])) {
        problems.push(`shot ${shot.id}: figure ${type.figure_type_id} (${type.name}) is rgb(${colour}) here but rgb(${seen}) elsewhere`);
      } else if (colour) {
        figureColours.set(type.figure_type_id, colour);
      }
      const name = figureNames.get(type.figure_type_id);
      if (name && type.name && name !== type.name) {
        warnings.push(`shot ${shot.id}: figure ${type.figure_type_id} is called "${type.name}" here and "${name}" elsewhere`);
      } else if (type.name) {
        figureNames.set(type.figure_type_id, type.name);
      }
    }

    for (const [index, frame] of (document.keyframes ?? []).entries()) {
      const camera = frame.camera ?? {};
      if (!camera.is_default && (!Number.isFinite(camera.scale) || camera.scale <= 0)) {
        problems.push(`shot ${shot.id}: keyframe ${index} has an impossible camera scale (${camera.scale})`);
      }
    }
  }

  return {
    ok: problems.length === 0,
    problems,
    warnings,
    checked_shots: [...docs.keys()],
  };
}
