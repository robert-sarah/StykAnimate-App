# The film workflow

How a stickman film goes from a story to a rendered film with these tools.

## 1. Paperwork

- `screenplay_parse` turns a script or a shot list into scenes, shots and dialogue.
- `film_new` starts the plan beside the project (`<project>.film.json`).
- `shot_add` fills the plan: framing, camera, action, dialogue, sound, frame range.
- `cast_add` names who plays whom, with the figure and the style notes.

## 2. The project

- `project_open` opens the `.styk` project; `project_info`, `figure_list` and
  `object_list` say what is in it.
- `timeline_list` maps keyframes to ticks. The film is edited in keyframes and ticks;
  `keyframe_at_tick` converts.

## 3. Animation, shot by shot

For each shot of the plan:

1. `keyframe_insert` holds the shot's first pose (copy the last keyframe).
2. `pose_set` places every figure: `root_x`, `root_y`, `scale`, `angles` in radians.
3. `keyframe_insert` the shot's last pose, `pose_set` it, then
   `keyframe_interpolate` fills the inbetweens with the easing the movement needs.
   Heavy movement wants `ease-in-out`; a hit or a stop wants `ease-out`.
4. `camera_move` gives the shot its cinematography: `pan` to follow, `zoom` for
   pressure, `shake` for impact, `dolly` to push in.
5. `project_save` after each finished shot. Saving is atomic; the app reads the file
   back at any time.

## 4. Dialogue and sound

- `caption_add` writes the subtitles shot by shot, in frames or seconds.
- `caption_export_srt` delivers them as an `.srt` for any player.
- `audio_list` shows the sound the project carries; sound itself is mixed in the
  app's audio timeline.

## 5. Before rendering

- `continuity_check`: overlaps, gaps, missing durations, a character who speaks but
  is not in the cast.
- `project_validate`: ids, figure types, keyframe structure.
- `render_plan`: one output per shot with its frame range and delivery settings.

## Notes

- Angles are **radians**, one per segment, in the figure type's segment order
  (`figure_list` gives the counts). The shortest turn between angles is the one the
  editor uses, so a tween never spins the long way around.
- Figures are addressed by `unique_id` (`object_list`), keyframes by index
  (`timeline_list`).
- Nothing leaves the machine: the tools read and write files under `--root`. An AI
  endpoint is used only when a person configures one with `--ai-config`.
