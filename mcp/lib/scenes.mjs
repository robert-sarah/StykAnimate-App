/**
 * Scene templates: the backgrounds and lighting of a film, as plans the animator
 * builds once and reuses across shots.
 *
 * A template names its layers back to front (sky, skyline, ground, foreground) with
 * parallax scroll factors, its palette, its props and its lighting notes. The plan
 * is data: it drives a background built in the app's builder, or a community
 * library background, and the parallax factors drive the camera's depth layers.
 */

const BASE = {width: 1920, height: 1080};

export const SCENE_TEMPLATES = {
  rooftop: {
    name: 'Rooftop at night',
    mood: 'quiet, wide, city lights',
    palette: {sky: '#10162b', horizon: '#2b3a67', ground: '#20293f', accent: '#ffd27a'},
    layers: [
      {id: 'sky', kind: 'gradient', parallax: 0, note: 'deep blue to purple'},
      {id: 'city', kind: 'silhouette', parallax: 0.15, note: 'window lights as small warm squares'},
      {id: 'roof', kind: 'ground', parallax: 0.5, note: 'flat roof with a ledge and an antenna'},
      {id: 'foreground', kind: 'prop', parallax: 1, note: 'ventilation unit at frame left'},
    ],
    props: ['antenna', 'ventilation unit', 'rooftop ledge', 'water tower'],
    lighting: 'cool key from the city below, warm rim on figures from the signs',
    typical_camera: 'slow pan along the ledge; push in on dialogue',
  },
  street: {
    name: 'City street at dawn',
    mood: 'open, empty, cold light',
    palette: {sky: '#f4b26a', horizon: '#e07a5f', ground: '#4a4e69', accent: '#f2e8cf'},
    layers: [
      {id: 'sky', kind: 'gradient', parallax: 0, note: 'sun low, long shadows'},
      {id: 'buildings', kind: 'facade', parallax: 0.2, note: 'two rows converging on the vanishing point'},
      {id: 'road', kind: 'ground', parallax: 0.6, note: 'wet asphalt with reflections'},
      {id: 'foreground', kind: 'prop', parallax: 1, note: 'street sign and a parked bicycle'},
    ],
    props: ['street sign', 'lampposts', 'bicycle', 'puddles'],
    lighting: 'long backlight, figures mostly silhouette with a lit edge',
    typical_camera: 'locked wide, then a handheld follow',
  },
  forest: {
    name: 'Forest clearing',
    mood: 'enclosed, green, dappled light',
    palette: {sky: '#cfe8cf', horizon: '#7fb069', ground: '#3e5641', accent: '#f5e663'},
    layers: [
      {id: 'sky', kind: 'gradient', parallax: 0, note: 'pale, seen only through the canopy'},
      {id: 'far_trees', kind: 'silhouette', parallax: 0.12, note: 'light green, soft'},
      {id: 'trunks', kind: 'props', parallax: 0.45, note: 'dark trunks crossing frame'},
      {id: 'ground', kind: 'ground', parallax: 0.7, note: 'grass, stones, a fallen log'},
      {id: 'foreground', kind: 'leaves', parallax: 1.15, note: 'branches at the frame edges'},
    ],
    props: ['fallen log', 'stones', 'ferns', 'fireflies'],
    lighting: 'dappled patches that move in the breeze; god rays in the morning',
    typical_camera: 'a slow dolly through the trunks',
  },
  space: {
    name: 'Orbit',
    mood: 'silent, huge, weightless',
    palette: {sky: '#05010f', horizon: '#241b4a', ground: '#3b3b5c', accent: '#6be5ff'},
    layers: [
      {id: 'stars', kind: 'field', parallax: 0, note: 'slow star drift'},
      {id: 'planet', kind: 'body', parallax: 0.05, note: 'a lit crescent at frame right'},
      {id: 'station', kind: 'structure', parallax: 0.3, note: 'solar panels catching the light'},
      {id: 'foreground', kind: 'debris', parallax: 1, note: 'slow tumbling panels'},
    ],
    props: ['planet', 'solar panels', 'cables', 'debris'],
    lighting: 'single hard key from the star, deep shadows, no fill',
    typical_camera: 'zero-g drift; figures float between keyframes',
  },
  interior: {
    name: 'Empty room',
    mood: 'stark, intimate, echoes',
    palette: {sky: '#f7f4ef', horizon: '#d9d2c5', ground: '#b7a99a', accent: '#d96c4b'},
    layers: [
      {id: 'wall', kind: 'flat', parallax: 0, note: 'one wall, one window'},
      {id: 'floor', kind: 'ground', parallax: 0.4, note: 'boards with a rug'},
      {id: 'furniture', kind: 'props', parallax: 0.8, note: 'a chair, a table, a lamp'},
      {id: 'foreground', kind: 'prop', parallax: 1.1, note: 'door frame at the edge'},
    ],
    props: ['chair', 'table', 'lamp', 'window', 'rug'],
    lighting: 'one window key, warm lamp practical, long window shadow across the floor',
    typical_camera: 'static compositions; cuts, not moves',
  },
  stage: {
    name: 'Theatre stage',
    mood: 'performed, artificial, playful',
    palette: {sky: '#2b0f2e', horizon: '#7b2d5e', ground: '#3d1f3c', accent: '#ffcf5c'},
    layers: [
      {id: 'backdrop', kind: 'flat', parallax: 0, note: 'curtain or painted flat'},
      {id: 'stage', kind: 'ground', parallax: 0.5, note: 'boards, footlights'},
      {id: 'props', kind: 'props', parallax: 0.85, note: 'flats and set pieces'},
      {id: 'curtain', kind: 'frame', parallax: 1.1, note: 'legs and border at the edges'},
    ],
    props: ['curtain', 'footlights', 'flats', 'podium'],
    lighting: 'footlights from below, follow spot for the lead',
    typical_camera: 'audience viewpoint; slow push toward the podium',
  },
};

export function sceneList() {
  return Object.entries(SCENE_TEMPLATES).map(([id, template]) => ({
    id,
    name: template.name,
    mood: template.mood,
    props: template.props,
  }));
}

/**
 * A scene template as a concrete placement plan: layer rectangles and prop anchors
 * on the delivery canvas, ready to build in the app's background builder.
 */
export function scenePlan(templateId, {width = BASE.width, height = BASE.height, flip = false} = {}) {
  const template = SCENE_TEMPLATES[templateId];
  if (!template) {
    throw new Error(`Unknown scene template: ${templateId}. Choose one of ${Object.keys(SCENE_TEMPLATES).join(', ')}.`);
  }
  return {
    template: templateId,
    name: template.name,
    canvas: {width, height},
    palette: template.palette,
    lighting: template.lighting,
    typical_camera: template.typical_camera,
    layers: template.layers.map((layer, index) => ({
      ...layer,
      z_order: index,
      rect: {x: 0, y: 0, width, height},
      scroll: layer.parallax === 0 ? 0 : flip ? -layer.parallax : layer.parallax,
    })),
    props: template.props.map((prop, index) => ({
      name: prop,
      anchor: {
        x: Math.round(width * (0.15 + 0.7 * ((index * 0.37) % 1))),
        y: Math.round(height * (0.62 + 0.25 * ((index * 0.61) % 1))),
      },
    })),
  };
}

/** Attach a scene template to a shot of the film plan. */
export function setShotScene(film, shotId, templateId) {
  const shot = (film.shots ?? []).find(candidate => candidate.id === shotId);
  if (!shot) throw new Error(`No shot ${shotId} in the plan.`);
  if (!SCENE_TEMPLATES[templateId]) {
    throw new Error(`Unknown scene template: ${templateId}.`);
  }
  shot.scene_template = templateId;
  return shot;
}
