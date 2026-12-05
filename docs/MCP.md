# MCP server: AI tools over project files

`mcp/` holds a Model Context Protocol server that lets AI assistants work on
StykAnimate projects and on the paperwork of a film. It is a development tool,
like `backend/`: it is not shipped inside the desktop app, it adds no dependency
to the app, and the browser build never loads it. `mcp/README.md` is the user
guide; this document is the contract.

## The boundary

- **Files, not the app.** The tools read and write project files under the
  server's `--root`. The engine owns the document while the app has it open
  (`engine/decisions/0019-engine-owns-the-document.md`): nothing here reaches
  into a running app, and nothing the tools write is applied to one. Save in the
  app before opening a project here; reopen in the app after saving here.
- **No new dependency.** The server is plain Node.js 22+ (`node:zlib`,
  `node:crypto`, `node:http`). A new dependency for it is a decision to raise,
  like any other.
- **Everything runs locally.** An AI endpoint is used only when a person starts
  the server with `--ai-config`, and the key lives in that file alone.

## The file contract

- **Reads** `.styk`, `.stkz` and `.stmv` containers in both versions (the layout
  `backend/native_format.py` documents as the oracle of `styk-formats`), and the
  plain JSON documents the app still opens. `.piv` and `.stk` decode through the
  Python codec oracle (`codecs/pivot_decoder.py`) when `python3` is available.
- **Writes** version-1 containers through an atomic file replacement: write the
  temporary file, then rename it over the destination. A failed save leaves the
  previous file untouched. The app reads version 1 indefinitely and upgrades it
  on its own next save.
- **Unknown fields survive.** Edits change only the values a tool names. A read,
  edit, write round trip returns every field the file carried, including ones
  this layer does not understand (`_styk` extensions, asset tables, source
  bytes).
- **Untrusted input.** A file is validated before it is parsed: the header, the
  checksums, the declared lengths and a 256 MB ceiling. A damaged file is
  refused with a named reason, never half-read.

## The edit contract

The document model is the stored one (`mcp/resources/document-model.md`).
Edits keep what `src/pivot/model.mjs` enforces on a pose: finite float32
values, angle arrays no longer than the figure type's segment count, unique
figure ids. A tween moves angles along the shortest turn, the way
`src/pivot/read-view.mjs` reads them, so a limb never rotates the long way.

Frame positions are keyframe indices plus the native tick timeline the
interface computes (`duration_raw` per keyframe, at least one tick for the
last). The film tools work in those ticks, or in seconds at the document fps.

## The film plan

Film paperwork is a sidecar, `<project>.film.json`, never a field inside the
project: it is a director's file (cast, shots, captions, delivery), it diffs
cleanly in version control, and it keeps the animation data clean. The sidecar
is plain JSON with a `version` field; unknown fields survive there too.

## Generated files

The pipeline writes four kinds of file, all plain and all the person's own:
project containers (`.styk`), storyboard sheets (`.svg`, XML-escaped text,
title-safe placements), the film plan sidecar, and render scripts (`sh`) whose
calls match `styk export <file> <tick | first-last> <out.png | folder>` exactly
(`engine/crates/styk-cli/src/export.rs`). A generated project is a normal
document with a ten-joint stickman per cast member (`mcp/lib/assembly.mjs`) and
opens in the app like any other project; its `_stykRig` field names the motion
roles and is an unknown field to the app, which keeps it intact. A render script
exports frame folders; encoding frames to a movie is the app's export sheet.

## Checks

`npm run mcp:test` runs `node --test mcp/test/*.test.mjs`: container round trips
and damage detection for both versions, pose and tween behaviour, camera moves,
the screenplay parser, continuity checks, SRT output, the render plan and the
protocol end to end through a real server. The tests build their own synthetic
projects; the repository's recorded fixtures stay untouched. `npm run lint`
covers `mcp/` with the rest of the repository.

## Inventory

`engine/inventory.tsv` covers `src/`, `codecs/`, `backend/`, `native/` and
`desktop/`. `mcp/` is outside that inventory on purpose: it is a tool of this
repository, not a module the app ships.
