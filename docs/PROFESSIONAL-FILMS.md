# Professional stickman films: what is missing, and the plan

StykAnimate already covers most of what an animator needs to *animate*: posing
with IK, two timelines, camera moves, particles, audio, and export to video,
GIF and frames. Turning that into a **film** — a scripted, storyboarded,
directed, mixed and delivered piece of work — needs a production layer around
the editor. This document is the audit of that layer, written before building
it: what a professional stickman film pipeline needs, what the app already
does, what is missing, and in what order the missing pieces are built.

## How a stickman film is actually made

1. **Writing** — a screenplay or at least a scene breakdown: who is where,
   what happens, what is said.
2. **Storyboard and shot list** — the film cut into shots: framing, camera
   move, duration in frames, action, dialogue.
3. **Layout** — figures, backgrounds, props placed per shot; character sheets
   keep a figure consistent between shots.
4. **Animation** — posing and timing, which the editor already does well.
5. **Dialogue and lip sync** — recorded voice, mouth shapes, subtitles.
6. **Sound design** — music, effects, ambience, mixed against picture.
7. **Post** — colour treatment, transitions between shots, titles and credits.
8. **Delivery** — one render per shot or one continuous film, at a delivery
   resolution and frame rate, plus festival/platform variants.

## Audit: what the app already has

| Need | Status in StykAnimate |
| --- | --- |
| Posing, IK, stretchy and 3D figures | Done |
| Simple and Advanced timelines, layers, folders, easing | Done |
| Camera moves, motion paths, camera follow, camera baking | Done |
| Audio: import, waveforms, trim, split, volume, fades, mix on export | Done |
| Particles and visual effects, brushes, fills, text, images | Done |
| Onion skin, guides, figure builder, community library | Done |
| Export MP4, WebM (alpha), GIF, APNG, PNG/JPEG/SVG, `.piv`/`.stk` | Done |
| Project format that keeps unknown data across open/save | Done |

## Audit: what is missing for professional films

### 1. Pre-production (missing entirely)

- **Screenplay and scene breakdown**: no text format for the story, no way to
  keep dialogue next to the animation it belongs to.
- **Storyboard and shot list**: no shot unit (framing, camera, duration,
  action), no board view, no shot-to-project workflow.
- **Character sheets and continuity**: figures can be saved as `.stkz`, but
  there is no cast list, no rule for which figure version a shot uses, and no
  continuity check (figure appears with the wrong style between shots).

### 2. Dialogue (missing entirely)

- **Voice recording** in the app.
- **Lip sync**: no mouth shapes or phoneme track, no automatic sync from an
  audio clip, no manual viseme editing.
- **Subtitles and captions**: no caption track, no SRT/ASS export, no burned-in
  captions.

### 3. Post-production (partial)

- **Shot assembly**: the timeline is one scene; a film is many shots. No scene
  or shot bin, no sequence assembly, no per-shot render list.
- **Transitions** between shots (cut, dissolve, wipe, fade) as first-class
  timeline objects.
- **Colour treatment**: VFX exist as effects, but there is no grading layer
  (exposure, contrast, saturation, LUT-style presets) that applies to a shot or
  to the whole film.
- **Titles and credits**: text exists as a figure, but no title-card tool with
  fades and safe-area guides.

### 4. Delivery (partial)

- **Batch render**: exporting is one export sheet at a time; there is no render
  queue, no per-shot presets, no overnight render of a whole film.
- **Delivery presets**: no named presets (1080p24 film, 4K, vertical, GIF
  loop), no loudness target for audio.

### 5. Automation and AI (missing entirely)

- **No headless access to projects**: everything the app can do needs a human
  at the window. An agent cannot inspect or edit a project, so no AI tooling
  can be built on top.
- **No MCP server**: AI assistants (Claude, Cursor, local models, ...) cannot
  connect to StykAnimate at all. This is the foundation every other AI feature
  needs, and it is what this fork builds first.

## What this fork adds

Built here, in order:

1. **`mcp/` — the StykAnimate MCP server** (this change). A complete Model
   Context Protocol server, zero dependencies, that lets any AI assistant
   read, inspect, edit and export StykAnimate and Pivot projects, and drive a
   full film pipeline: screenplay, storyboard, shots, cast, subtitles, render
   plan. See [MCP.md](MCP.md). *Done.*
2. **Film pipeline tools** on top of the MCP server: screenplay → shot list,
   storyboard management, auto-tweening between poses, camera move presets,
   caption tracks with SRT export, continuity checks, and a render plan that a
   batch renderer can execute. *Done.*
3. **A motion library**: procedural walk, run, idle, jump, punch, kick, wave,
   nod, fall and fight-combo presets with professional staging, rig-role mapping
   per figure and lip-sync viseme timing from dialogue. *Done.*
4. **Storyboards, scenes and assembly**: printable storyboard sheets (SVG),
   scene templates with parallax layer plans, and generated shot projects — a
   ten-joint stickman per cast member on the stage, ready to animate. *Done.*
5. **Sound and cinematography**: mix cue sheets (text and CSV), the dialogue
   recording sheet, the loudness plan, cinema camera moves (push in, crane, whip
   pan, handheld, dutch roll, dolly zoom) and keyed fades with edit plans for
   dissolves and whips. *Done.*
6. **Titles and delivery**: title cards in the title-safe area, credits,
   delivery presets (1080p, 4K, cinema scope, vertical, social, GIF, alpha,
   frames) and a director's report: length, average shot length, pacing,
   dialogue density, caption coverage. *Done.*
7. **One-call filmmaking and the render queue**: `film_scaffold` generates a
   complete animatable short film (title card, story beats with motion keyed in,
   dialogue with captions, sound cues, credits) and the render queue turns the
   plan into `styk export` calls for a night render, with a checklist of what must
   hold first. *Done.*
8. **Conform and continuity**: frame-rate changes without drift (24 → 25/30,
   exact ratios, one rounding), slow motion and fast motion with the plan and the
   project both handled, and a visual continuity check across shots (canvas, rate,
   figure colours and names, project lengths, cameras). *Done.*
9. **Production calendar**: shot estimates (setup, lip sync, revision passes),
   working days with capacity, day planning that never splits a shot, buffer and
   unit days, milestones (storyboard lock, animation lock, mix, delivery), studio
   sheet, CSV and an on-track status. *Done.*
10. **AI bridge**: the server can route its own tools through an AI model
   (any OpenAI-compatible or Anthropic-style endpoint, configured by the
   person who runs it) so a local model can generate storyboards or inbetween
   poses without a human pasting JSON. *Done.*

Later, in the app itself (needs the engine and the interface, so it follows
the headless layer): storyboard panel, shot bin and sequence assembly,
lip-sync track, captions in the timeline, grading layer, render queue.

## Design rules for this work

- The engine owns the document. Headless tools edit project *files* through
  the published container and document formats, never by reaching into the
  running app's state.
- Files stay lossless: unknown fields survive a headless round trip, exactly
  like the app's own open/save.
- No new runtime dependency for the app. The MCP server is plain Node.js and
  is not shipped inside the desktop app.
- Everything runs on the person's machine. Sending a project to an AI is the
  person's explicit choice through their own MCP client and their own keys.
