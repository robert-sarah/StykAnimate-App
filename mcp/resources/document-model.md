# The document model

What a StykAnimate project file holds, as these tools see it.

A `.styk` project is a container: a header, a checksum and a compressed JSON
document (`.stkz` is one figure, `.stmv` is a movie; the shape is the same). The
app reads containers of both versions and plain JSON documents; these tools write
version 1, which the app keeps reading and upgrades on its own next save.

## Top level

- `version` — the document version (currently 5).
- `canvas_width`, `canvas_height`, `fps` — the scene and its frame rate.
- `backgrounds` — backgrounds a keyframe can show.
- `figure_types` — the cast's body plans: `figure_type_id`, `name`, `segments`
  (each with `segment_id`, `parent_id`, `length`, `angle_rad`, `thickness`,
  `bend_rad`, a primitive kind and a colour), `polyfills`, `image_assets`,
  `text_assets`.
- `keyframes` — the animation, in order.
- `_styk` — the app's own extensions: `name`, `layers`, `layerSheet`,
  `frameSources`, `animation` (property channels), `cameraMotion`, `vfxClips`,
  `audio`. Unknown fields here survive every open, edit and save.

## Keyframes

Each keyframe holds one pose of the whole scene:

- `duration_raw` — how many ticks it lasts (the last keyframe lasts at least one).
- `camera` — `{is_default, x, y, scale, angle_rad}`.
- `objects` — one entry per figure instance, addressed by `unique_id`:
  `figure_type_id`, `root_x`, `root_y`, `scale`, `angles` (radians, one per
  segment), `lengths`, `bends`, `transparency`, `opacity`, `join`, colour
  overrides.
- `object_draw_order` — the paint order.

The tick timeline is the one the editor computes: keyframes sit back to back in
ticks, `timeline_list` gives `index`, `start`, `count` per keyframe.

## How the tools edit

- A pose change validates the way the editor does: finite float32 values, arrays
  no longer than the figure's segment count.
- A tween moves angles along the **shortest turn**, so a limb never rotates the
  long way.
- Nothing deletes unknown fields; a save is a whole-document write through an
  atomic file replacement.

The engine owns the document while the app is open (`docs/engine/editing.md`).
These tools edit the *file*: save the project in the app before opening it here,
and reopen it in the app after saving here.
