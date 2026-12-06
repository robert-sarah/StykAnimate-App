/**
 * Assembly: build a real project file for a shot, ready to animate.
 *
 * `newProjectDocument` generates a native document (the shape the app reads) with a
 * classic ten-joint stickman figure per cast member, standing on the shot's stage at
 * the delivery canvas, with a held first keyframe and the scene named. The result is
 * written as a `.styk` container by `project_save`, so an AI or a person can go from
 * shot list to an animatable project in one step.
 *
 * The stickman is the same construction the app starts with (`startup-document.mjs`
 * in `docs/ARCHITECTURE.md`): torso, head, two arms and two legs, fixed lengths.
 */

const SEGMENTS = [
  {name: 'torso', parent: 0, length: 62, angle: -Math.PI / 2, thickness: 10, primitive: 0},
  {name: 'head', parent: 1, length: 22, angle: -Math.PI / 2, thickness: 18, primitive: 3},
  {name: 'upper_arm_l', parent: 1, length: 34, angle: -Math.PI / 2 - 0.5, thickness: 8, primitive: 0},
  {name: 'forearm_l', parent: 3, length: 32, angle: -0.35, thickness: 8, primitive: 0},
  {name: 'upper_arm_r', parent: 1, length: 34, angle: -Math.PI / 2 + 0.5, thickness: 8, primitive: 0},
  {name: 'forearm_r', parent: 5, length: 32, angle: 0.35, thickness: 8, primitive: 0},
  {name: 'thigh_l', parent: 1, length: 42, angle: Math.PI / 2 - 0.22, thickness: 9, primitive: 0},
  {name: 'shin_l', parent: 7, length: 42, angle: 0.18, thickness: 9, primitive: 0},
  {name: 'thigh_r', parent: 1, length: 42, angle: Math.PI / 2 + 0.22, thickness: 9, primitive: 0},
  {name: 'shin_r', parent: 9, length: 42, angle: -0.18, thickness: 9, primitive: 0},
];

const PALETTE = [
  [26, 115, 232], [218, 82, 68], [52, 168, 83], [244, 180, 0],
  [142, 68, 173], [0, 150, 136], [255, 112, 67], [120, 144, 156],
];

/** One stickman figure type, with the joints a rig maps to motion roles.
 *  Primitive codes are the editor's (src/pivot/model.mjs): 0 = line, 3 = filled
 *  circle. Code 2 is an image segment, which draws nothing without an asset. */
export function stickmanFigureType(figureTypeId, name, colorRgb = PALETTE[0]) {
  return {
    figure_type_id: figureTypeId,
    name,
    segment_count: SEGMENTS.length,
    segments: SEGMENTS.map((segment, index) => {
      const head = segment.primitive === 3;
      return {
        segment_id: index + 1,
        parent_id: segment.parent === 0 ? 0 : segment.parent,
        length: segment.length,
        angle_rad: segment.angle,
        thickness: segment.thickness,
        bend_rad: 0,
        primitive_code: segment.primitive,
        aux_code: 0,
        flags: segment.primitive,
        segment_type: head ? 'circle' : 'line',
        segment_kind: head ? 'circleFill' : 'line',
        color_rgb: colorRgb,
        transparency: 0,
        extra_u16: 0,
        extra_u8_a: 0,
        extra_u8_b: 0,
        extra: [0, 0, 0],
        visible: true,
        z_order: index + 1,
        is_static: false,
        flag_bits: {is_static: false},
      };
    }),
    polyfills: [],
    image_assets: [],
    text_assets: [],
    _stykRig: {
      torso: 0, head: 1,
      arm_l: 2, forearm_l: 3, arm_r: 4, forearm_r: 5,
      leg_l: 6, shin_l: 7, leg_r: 8, shin_r: 9,
    },
  };
}

/** The default rig roles of the generated stickman, for motion_apply. */
export const STICKMAN_RIG = {
  torso: 0, head: 1,
  arm_l: 2, forearm_l: 3, arm_r: 4, forearm_r: 5,
  leg_l: 6, shin_l: 7, leg_r: 8, shin_r: 9,
};

/**
 * A new project document: delivery canvas and fps, one stickman per cast member
 * (or a single hero figure when no cast is given), a named scene and a held first
 * keyframe with the default camera.
 */
export function newProjectDocument({
  title = 'New shot',
  canvas = {width: 1920, height: 1080},
  fps = 24,
  cast = [],
  scene = null,
  hold_ticks = 1,
} = {}) {
  const members = cast.length ? cast : [{name: 'Hero'}];
  const figureTypes = members.map((member, index) => {
    const color = member.color_rgb ?? PALETTE[index % PALETTE.length];
    return stickmanFigureType(index + 1, member.name ?? `Figure ${index + 1}`, color);
  });
  const groundY = Math.round(canvas.height * 0.72);
  const objects = members.map((member, index) => {
    const spread = members.length === 1 ? 0 : (index - (members.length - 1) / 2) * Math.round(canvas.width * 0.22);
    return {
      object_slot: index,
      unique_id: index + 1,
      figure_type_id: index + 1,
      root_x: Math.round(canvas.width / 2 + spread),
      root_y: groundY,
      scale: (canvas.height / 1080) * 1,
      color_override_raw: 0,
      field28: 0,
      angles: figureTypes[index].segments.map(segment => segment.angle_rad),
      len_flag: 0,
      lengths: [],
      bend_flag: 0,
      bends: [],
      join: null,
      color_override_rgb: [0, 0, 0],
      color_override_mix: 0,
      transparency: 0,
      opacity: 1,
    };
  });
  return {
    version: 5,
    canvas_width: canvas.width,
    canvas_height: canvas.height,
    fps,
    auto_easing: false,
    auto_easing_disabled_raw: 1,
    auto_easing_source: 'file',
    backgrounds: [],
    figure_types: figureTypes,
    keyframes: [
      {
        duration_raw: hold_ticks,
        background_id: 0,
        background_id_b: 0,
        background_mix: 0,
        camera: {is_default: true, x: 0, y: 0, scale: 1, angle_rad: 0},
        objects,
        object_draw_order: objects.map((_, index) => index),
        object_draw_order_unique_ids: objects.map(object => object.unique_id),
        _styk: {},
        inbetweens: [],
        hidden: false,
      },
    ],
    _styk: {
      format: 'styk',
      format_version: 2,
      name: title,
      layers: [{id: 'l1', name: 'Layer 1'}],
      frameSources: {},
      layerSheet: null,
    },
    total_output_frames: hold_ticks,
    duration_seconds: hold_ticks / (fps || 24),
  };
}
