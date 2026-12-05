# The StykAnimate MCP server

An AI assistant that can animate. This server speaks the Model Context Protocol,
so any MCP client (Claude, Cursor, a local model, your own script) can open a
StykAnimate project, read it, pose figures, tween keyframes, move the camera and
drive a whole stickman film to a render plan — on this machine, with nothing
uploaded anywhere.

- Zero dependencies: Node.js 22+ is the only requirement.
- Files only: the tools read and write project files under a root folder. The
  running app is not involved and is not controlled.
- Complete film pipeline: screenplay → storyboard → shots → projects → poses and
  tweens → motion library → camera → lip sync → captions → titles and credits →
  continuity → film report → render plan.
- A motion library: walk, run, idle, jump, punch, kick, wave, nod, fall and a
  fight combo, with professional staging (anticipation, action, follow-through)
  and seamless cycles.
- Printable storyboards (SVG), scene templates with parallax layer plans, and
  generated shot projects: a ten-joint stickman per cast member standing on the
  stage, ready to animate in one step.
- Sound design paperwork (cue sheets, ADR recording sheet, loudness plan), cinema
  camera moves (push in, crane, whip pan, handheld, dutch roll, dolly zoom) and
  keyed fades with edit plans for dissolves and whips.
- One-call filmmaking: `film_scaffold` generates a complete animatable short film
  (title card, story beats with motion keyed in, dialogue with captions, sound
  cues, credits), and the render queue turns the plan into `styk export` calls for
  a night render.
- Conform and continuity: move a film between frame rates without drift, slow a
  shot down or speed it up with the plan and the project both handled, and check
  visual continuity across shots before the render.
- A production calendar: shot estimates with revision passes, working days and
  capacity, milestones (storyboard lock, animation lock, mix, delivery) and a
  studio sheet, a CSV and an on-track status.

## Run it

```sh
node mcp/stykanimate-mcp.mjs --root ~/films        # stdio, what MCP clients spawn
node mcp/stykanimate-mcp.mjs --root ~/films --http 8787   # or over HTTP
```

`npm run mcp` and `npm run mcp:test` do the same from the repository root.

### In Claude Desktop, Claude Code, or any MCP client

```json
{
  "mcpServers": {
    "stykanimate": {
      "command": "node",
      "args": ["/path/to/StykAnimate-App/mcp/stykanimate-mcp.mjs", "--root", "/path/to/your/films"]
    }
  }
}
```

Over HTTP, the endpoint is `POST /mcp` with a JSON-RPC body, and `GET /health`
answers with the server identity.

## What the tools do

| Group | Tools |
| --- | --- |
| Projects | `project_open`, `project_info`, `project_validate`, `project_save`, `formats_supported`, `pivot_decode` |
| Structure | `figure_list`, `object_list`, `layer_list`, `audio_list`, `timeline_list`, `keyframe_at_tick` |
| Animation | `pose_get`, `pose_set`, `keyframe_insert`, `keyframe_delete`, `keyframe_interpolate` |
| Motion library | `motion_list`, `rig_map`, `motion_apply` (walk, run, idle, jump, punch, kick, wave, nod, shake_head, fall, fight_combo) |
| Lip sync | `lipsync_line`, `lipsync_shot`, `lipsync_visemes` |
| Cinematography | `camera_get`, `camera_set`, `camera_move` (pan, zoom, dolly, shake) |
| Film pipeline | `screenplay_parse`, `film_new`, `film_load`, `film_save`, `film_info`, `shot_add`, `shot_update`, `shot_remove`, `shot_list`, `cast_add`, `cast_list`, `caption_add`, `caption_export_srt`, `continuity_check`, `render_plan` |
| Storyboards and assembly | `storyboard_svg`, `shot_list_sheet`, `scene_list`, `scene_plan`, `scene_set_shot`, `project_generate` |
| Titles and delivery | `title_card`, `credits_roll`, `title_captions`, `film_report`, `delivery_presets`, `delivery_set` |
| Sound and cinematography | `sound_cue_add`, `sound_cue_remove`, `sound_cue_sheet`, `sound_cue_csv`, `adr_sheet`, `loudness_plan`, `cinema_moves`, `cinema_camera`, `transition_list`, `transition_apply` |
| Scaffolding and rendering | `beat_list`, `film_scaffold`, `render_queue`, `render_script`, `render_checklist` |
| Conform and continuity | `conform_ratio`, `conform_plan`, `conform_apply`, `speed_plan`, `retime_project`, `consistency_check` |
| Production scheduling | `schedule_new`, `schedule_estimate`, `schedule_plan`, `schedule_add_day`, `schedule_assign`, `schedule_add_milestone`, `schedule_sheet`, `schedule_csv`, `schedule_status` |
| AI bridge | `ai_status`, `ai_complete` |

Three prompts get a client started: `direct_a_film` (story → rendered plan),
`inbetween_shot` (tween one shot with proper timing) and `polish_dialogue`.
Two resources carry the know-how: `styk://film-workflow` and
`styk://document-model`.

## The film plan

Film paperwork lives beside the project as `<project>.film.json`: cast, shots
with framing and camera, dialogue, sound notes, captions and the delivery
settings. It is a plain JSON file: version it, diff it, edit it by hand.

## The AI bridge (optional)

`--ai-config` names a JSON file with an endpoint to route prompts through, so a
model can draft storyboards or dialogue for the tools to apply:

```json
{
  "provider": "openai-compatible",
  "baseUrl": "http://127.0.0.1:11434/v1",
  "model": "qwen3:14b",
  "apiKey": ""
}
```

`"anthropic"` is also understood. The key lives in that file only: it is never
logged, never returned by a tool and never written into a project. Nothing is
sent anywhere until a person runs `ai_complete`.

## Safety and files

- Tools stay under `--root`; a path outside it is refused with an explanation.
- Saves are atomic: a failed save leaves the file as it was.
- Unknown fields in a project survive every read, edit and write — the file the
  app reads is the file that comes back.
- The server writes version-1 containers, which the app reads indefinitely and
  upgrades on its next save.

## Tests

```sh
npm run mcp:test        # node --test mcp/test/*.test.mjs
```

The tests cover the container formats (both versions, damage detection), the
document model (poses, tweens with shortest-turn angles, camera moves), the
motion library (rig mapping, cycles and staged actions), lip sync timing, titles
and credits, the film report and delivery presets, storyboard and scene plans,
project generation round trips, sound cue sheets and loudness plans, cinema
camera moves and keyed fades, and the protocol end to end through a real server
instance.
