/**
 * The tool set an AI client sees: project inspection and editing, the animation
 * timeline, and the film production paperwork. Every handler returns MCP content
 * (`jsonResult`), and every error message says what to do instead.
 *
 * Files stay under the server's root directory: a connected model can work on the
 * projects a person points it at, not on the whole disk.
 */
import {existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import {decodeContainer, encodeContainer, readProjectFile, kindOfPath} from './container.mjs';
import {
  applyCameraMove, deleteKeyframe, getCamera, getPose, insertKeyframe, interpolateBetween,
  keyframeAtTick, listAudio, listFigures, listLayers, listObjects, requireDocument,
  sceneInfo, setCamera, setPose, timeline, validateDocument,
} from './document.mjs';
import {
  addCaption, addCast, addShot, captionsToSrt, continuityCheck, newFilm, parseScreenplay,
  removeShot, renderPlan, updateShot,
} from './film.mjs';

const numberSchema = (description, extras = {}) => ({type: 'number', description, ...extras});
const integerSchema = (description, extras = {}) => ({type: 'integer', description, ...extras});
const stringSchema = (description, extras = {}) => ({type: 'string', description, ...extras});
const objectSchema = (description, properties, required = []) => ({
  type: 'object',
  description,
  properties,
  required,
  additionalProperties: false,
});

export class Session {
  constructor({root = process.cwd(), ai = null} = {}) {
    this.root = resolve(root);
    this.ai = ai;
    this.documents = new Map();
    this.films = new Map();
    this.activeProject = null;
    this.activeFilm = null;
  }

  /** A path as an absolute path inside the server root, or an explanation of why not. */
  path(name) {
    const candidate = isAbsolute(name) ? resolve(name) : resolve(this.root, name);
    const fromRoot = relative(this.root, candidate);
    if (fromRoot.startsWith('..') || isAbsolute(fromRoot)) {
      throw new Error(`${name} is outside the server root ${this.root}. Point the server at your projects folder.`);
    }
    return candidate;
  }

  project(name = null) {
    const path = name ? this.path(name) : this.activeProject;
    if (!path) throw new Error('No project is open. Call project_open with a file path first.');
    const document = this.documents.get(path);
    if (!document) throw new Error(`${path} is not open. Call project_open first.`);
    return {path, document};
  }

  openProject(name) {
    const path = this.path(name);
    const {document} = readProjectFile(path);
    requireDocument(document);
    this.documents.set(path, document);
    this.activeProject = path;
    return path;
  }

  saveProject(name = null) {
    const {path, document} = this.project(name);
    const kind = kindOfPath(path) ?? 'styk';
    const bytes = encodeContainer(document, kind);
    atomicWrite(path, bytes);
    return {path, bytes: bytes.length, kind};
  }

  film(name = null) {
    if (name) {
      const path = this.path(name);
      const film = this.films.get(path);
      if (!film) throw new Error(`${path} has no film plan. Call film_new or film_load first.`);
      return {path, film};
    }
    if (!this.activeFilm) throw new Error('No film plan is open. Call film_new first.');
    return this.activeFilm;
  }
}

function atomicWrite(path, data) {
  mkdirSync(dirname(path), {recursive: true});
  const temporary = join(dirname(path), `.${process.pid}-${Date.now()}-${String(path).split(sep).at(-1)}.tmp`);
  writeFileSync(temporary, data);
  renameSync(temporary, path);
}

function filmPathFor(projectPath) {
  return `${projectPath}.film.json`;
}

/** Every tool the server offers, with its JSON Schema and its handler. */
export function buildTools(session) {
  const tools = [];
  const tool = (name, description, inputSchema, handler) => tools.push({name, description, inputSchema, handler});

  // ---- Project files -------------------------------------------------------
  tool(
    'project_open',
    'Open a StykAnimate project (.styk, .stkz, .stmv or a JSON document) and make it the active project.',
    objectSchema('The file to open.', {path: stringSchema('Project path, relative to the server root.')}, ['path']),
    ({path}) => {
      const opened = session.openProject(path);
      return projectSummary(session, opened);
    },
  );

  tool(
    'project_info',
    'Scene facts of the active project: canvas, fps, figures, keyframes, layers, audio and duration.',
    objectSchema('Which project.', {path: stringSchema('Optional project path; the active project when omitted.')}),
    ({path}) => projectSummary(session, path),
  );

  tool(
    'project_validate',
    'Structural checks before a render: duplicate ids, unknown figure types, malformed keyframes.',
    objectSchema('Which project.', {path: stringSchema('Optional project path; the active project when omitted.')}),
    ({path}) => {
      const {document} = session.project(path);
      return validateDocument(document);
    },
  );

  tool(
    'project_save',
    'Save the active project back to its file as a version-1 container the app reads and upgrades itself.',
    objectSchema('Where to save.', {
      path: stringSchema('Optional destination; the file it was opened from when omitted.'),
      format: stringSchema('Container kind: styk (project), stkz (figure) or stmv (movie).', {enum: ['styk', 'stkz', 'stmv']}),
    }),
    ({path, format}) => {
      const target = path ? session.path(path) : session.project().path;
      const document = session.project().document;
      const kind = format ?? kindOfPath(target) ?? 'styk';
      atomicWrite(target, encodeContainer(document, kind));
      return {saved: target, kind};
    },
  );

  tool(
    'formats_supported',
    'Which project files this server reads and writes, and how.',
    objectSchema('No arguments.'),
    () => ({
      reads: ['.styk (container v1 and v2)', '.stkz (container v1 and v2)', '.stmv (container v1 and v2)', '.json (plain document)'],
      writes: ['.styk / .stkz / .stmv as container v1, which the app reads indefinitely'],
      pivot: '.piv and .stk decode through codecs/pivot_decoder.py when Python is available (pivot_decode tool)',
      notes: 'Edits change the project file only after project_save. Unknown fields survive every edit.',
    }),
  );

  tool(
    'pivot_decode',
    'Decode a Pivot .piv or .stk figure through the repository codec oracle (needs python3) and return its JSON report.',
    objectSchema('What to decode.', {path: stringSchema('Pivot file path, relative to the server root.')}, ['path']),
    async ({path}) => {
      const target = session.path(path);
      const {execFileSync} = await import('node:child_process');
      const reportPath = join(dirname(target), `.pivot-report-${Date.now()}.json`);
      try {
        execFileSync(
          process.env.STYK_PYTHON || 'python3',
          [join(session.root, 'codecs', 'pivot_decoder.py'), target, '--out', reportPath, '--mode', 'fast'],
          {stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000},
        );
        return JSON.parse(readFileSync(reportPath, 'utf8'));
      } finally {
        try {
          writeFileSync(reportPath, '');
          renameSync(reportPath, join(dirname(target), `.pivot-report-${Date.now()}-done.json`));
        } catch {
          // The report is scratch output; leaving one behind is not worth an error.
        }
      }
    },
  );

  // ---- Structure -----------------------------------------------------------
  tool(
    'figure_list',
    'The figure types defined in the project: names, ids, segments and assets.',
    objectSchema('Which project.', {path: stringSchema('Optional project path.')}),
    ({path}) => listFigures(session.project(path).document),
  );

  tool(
    'object_list',
    'The figure instances placed in the film, with the keyframes each one appears in.',
    objectSchema('Which project.', {path: stringSchema('Optional project path.')}),
    ({path}) => listObjects(session.project(path).document),
  );

  tool(
    'layer_list',
    'Animation layers and folders.',
    objectSchema('Which project.', {path: stringSchema('Optional project path.')}),
    ({path}) => listLayers(session.project(path).document),
  );

  tool(
    'audio_list',
    'Audio tracks and clips in the project.',
    objectSchema('Which project.', {path: stringSchema('Optional project path.')}),
    ({path}) => listAudio(session.project(path).document),
  );

  tool(
    'timeline_list',
    'The stored keyframes with their tick ranges: index, start tick, tick count, camera and object count.',
    objectSchema('Which project and range.', {
      path: stringSchema('Optional project path.'),
      from_tick: integerSchema('First tick to include.'),
      to_tick: integerSchema('Last tick to include.'),
    }),
    ({path, from_tick, to_tick}) => {
      const {document} = session.project(path);
      let entries = timeline(document);
      if (from_tick !== undefined) entries = entries.filter(entry => entry.start + entry.count > from_tick);
      if (to_tick !== undefined) entries = entries.filter(entry => entry.start <= to_tick);
      return {entries, duration_ticks: timeline(document).reduce((sum, entry) => sum + entry.count, 0)};
    },
  );

  tool(
    'keyframe_at_tick',
    'Which stored keyframe holds a tick, and when it starts.',
    objectSchema('Which tick.', {
      path: stringSchema('Optional project path.'),
      tick: integerSchema('Tick on the native timeline.'),
    }, ['tick']),
    ({path, tick}) => keyframeAtTick(session.project(path).document, tick),
  );

  // ---- Poses and camera ----------------------------------------------------
  tool(
    'pose_get',
    'The pose of one figure instance in one keyframe: root, scale, angles, lengths, bends.',
    objectSchema('Which figure and keyframe.', {
      path: stringSchema('Optional project path.'),
      unique_id: integerSchema('Figure instance id, from object_list.'),
      keyframe: integerSchema('Keyframe index, from timeline_list.'),
    }, ['unique_id', 'keyframe']),
    ({path, unique_id, keyframe}) => getPose(session.project(path).document, unique_id, keyframe),
  );

  tool(
    'pose_set',
    'Set pose values on one figure instance in one keyframe. Only the fields given change.',
    objectSchema('The pose.', {
      path: stringSchema('Optional project path.'),
      unique_id: integerSchema('Figure instance id.'),
      keyframe: integerSchema('Keyframe index.'),
      pose: objectSchema('Pose values: root_x, root_y, scale, angles, lengths, bends, transparency, opacity.', {
        root_x: numberSchema('Root x in canvas units.'),
        root_y: numberSchema('Root y in canvas units.'),
        scale: numberSchema('Scale multiplier.'),
        angles: {type: 'array', items: numberSchema('Joint angle in radians.'), description: 'One angle per segment, in segment order.'},
        lengths: {type: 'array', items: numberSchema('Segment length.'), description: 'Per-segment lengths where the figure stretches.'},
        bends: {type: 'array', items: numberSchema('Bend in radians.'), description: 'Per-segment bends for curved segments.'},
        transparency: numberSchema('Transparency, 0 to 1.'),
        opacity: numberSchema('Opacity, 0 to 1.'),
        visible: {type: 'boolean', description: 'Whether the figure is drawn in this keyframe.'},
      }),
    }, ['unique_id', 'keyframe', 'pose']),
    ({path, unique_id, keyframe, pose}) => setPose(session.project(path).document, unique_id, keyframe, pose),
  );

  tool(
    'camera_get',
    'The camera of one keyframe: x, y, scale, angle and whether it is the default camera.',
    objectSchema('Which keyframe.', {
      path: stringSchema('Optional project path.'),
      keyframe: integerSchema('Keyframe index.'),
    }, ['keyframe']),
    ({path, keyframe}) => getCamera(session.project(path).document, keyframe),
  );

  tool(
    'camera_set',
    'Set the camera of one keyframe.',
    objectSchema('The camera.', {
      path: stringSchema('Optional project path.'),
      keyframe: integerSchema('Keyframe index.'),
      camera: objectSchema('Camera values.', {
        x: numberSchema('Camera x.'),
        y: numberSchema('Camera y.'),
        scale: numberSchema('Camera scale.'),
        angle_rad: numberSchema('Camera roll in radians.'),
        is_default: {type: 'boolean', description: 'True resets the keyframe to the default camera.'},
      }),
    }, ['keyframe', 'camera']),
    ({path, keyframe, camera}) => setCamera(session.project(path).document, keyframe, camera),
  );

  tool(
    'camera_move',
    'Apply a camera move over a tick range: pan, zoom, dolly, shake or static, on the move curve.',
    objectSchema('The move and range.', {
      path: stringSchema('Optional project path.'),
      move: objectSchema('The move.', {
        type: stringSchema('Move kind.', {enum: ['pan', 'zoom', 'dolly', 'shake', 'static']}),
        dx: numberSchema('Horizontal travel for pan and dolly.'),
        dy: numberSchema('Vertical travel for pan.'),
        amount: numberSchema('Scale change for zoom and dolly (0.2 is a fifth).'),
        amplitude: numberSchema('Shake amplitude in canvas units.'),
        roll: numberSchema('Shake roll in radians.'),
        frequency: numberSchema('Shake frequency.'),
        strength: numberSchema('Overall multiplier.'),
      }, ['type']),
      from_tick: integerSchema('First tick of the move.'),
      to_tick: integerSchema('Last tick of the move.'),
    }, ['move']),
    ({path, move, from_tick, to_tick}) =>
      applyCameraMove(session.project(path).document, move, {from_tick, to_tick}),
  );

  tool(
    'keyframe_insert',
    'Insert a keyframe after another one, as a copy of it or of another keyframe.',
    objectSchema('Where to insert.', {
      path: stringSchema('Optional project path.'),
      after: integerSchema('Keyframe index to insert after; -1 appends at the end.'),
      copy_from: integerSchema('Keyframe to copy; the keyframe being followed when omitted.'),
      duration_ticks: integerSchema('How many ticks the new keyframe lasts.'),
    }, ['after']),
    ({path, after, copy_from, duration_ticks}) => {
      const {document} = session.project(path);
      const index = insertKeyframe(document, after, {copyFrom: copy_from ?? after, duration_raw: duration_ticks ?? 1});
      return {inserted: index};
    },
  );

  tool(
    'keyframe_delete',
    'Delete a stored keyframe. The film keeps at least one.',
    objectSchema('Which keyframe.', {
      path: stringSchema('Optional project path.'),
      index: integerSchema('Keyframe index to delete.'),
    }, ['index']),
    ({path, index}) => deleteKeyframe(session.project(path).document, index),
  );

  tool(
    'keyframe_interpolate',
    'Fill inbetween keyframes between two neighbouring keyframes: a clean tween with easing.',
    objectSchema('The gap to fill.', {
      path: stringSchema('Optional project path.'),
      from: integerSchema('First keyframe index.'),
      to: integerSchema('Second keyframe index (from + 1).'),
      count: integerSchema('How many inbetweens to insert.'),
      ease: stringSchema('Easing curve.', {enum: ['linear', 'ease-in', 'ease-out', 'ease-in-out']}),
    }, ['from', 'to', 'count']),
    ({path, from, to, count, ease}) =>
      interpolateBetween(session.project(path).document, from, to, count, {ease: ease ?? 'ease-in-out'}),
  );

  // ---- Film production -----------------------------------------------------
  tool(
    'screenplay_parse',
    'Parse a screenplay or shot list into scenes, shots and dialogue (Fountain-like headings and cues).',
    objectSchema('The text.', {text: stringSchema('Screenplay or shot-list text.')}, ['text']),
    ({text}) => parseScreenplay(text),
  );

  tool(
    'film_new',
    'Start a new film plan beside the active project (a <project>.film.json sidecar): title, delivery canvas and fps.',
    objectSchema('The film.', {
      title: stringSchema('Film title.'),
      fps: integerSchema('Delivery frame rate.'),
      width: integerSchema('Delivery width in pixels.'),
      height: integerSchema('Delivery height in pixels.'),
    }),
    ({title, fps, width, height}) => {
      const project = session.activeProject;
      const path = project ? filmPathFor(project) : session.path('film.film.json');
      const film = newFilm({title, fps, width, height});
      session.films.set(path, film);
      session.activeFilm = {path, film};
      return {path, film};
    },
  );

  tool(
    'film_load',
    'Load a film plan sidecar.',
    objectSchema('Which plan.', {path: stringSchema('Path of the .film.json sidecar.')}, ['path']),
    ({path}) => {
      const target = session.path(path);
      const film = JSON.parse(readFileSync(target, 'utf8'));
      session.films.set(target, film);
      session.activeFilm = {path: target, film};
      return {path: target, title: film.title, shots: film.shots?.length ?? 0};
    },
  );

  tool(
    'film_save',
    'Write the open film plan to its sidecar file.',
    objectSchema('Where to save.', {path: stringSchema('Optional destination; defaults to the path of the open plan.')}),
    ({path}) => {
      const {path: current, film} = session.film(path);
      const target = path ? session.path(path) : current;
      atomicWrite(target, Buffer.from(`${JSON.stringify(film, null, 2)}\n`, 'utf8'));
      return {saved: target};
    },
  );

  tool(
    'film_info',
    'The open film plan: title, cast, shots, captions and delivery settings.',
    objectSchema('No arguments.'),
    () => {
      const {film} = session.film();
      return film;
    },
  );

  tool(
    'shot_list',
    'The shots of the open film plan, in order.',
    objectSchema('No arguments.'),
    () => {
      const {film} = session.film();
      return film.shots;
    },
  );

  tool(
    'shot_add',
    'Add a shot to the film plan: framing, camera, action, dialogue, sound and its frame range.',
    objectSchema('The shot.', {
      id: stringSchema('Shot id, e.g. SH7.'),
      scene: stringSchema('Scene id the shot belongs to.'),
      title: stringSchema('Shot title.'),
      start_frame: integerSchema('First frame in the film.'),
      duration_frames: integerSchema('Length in frames.'),
      framing: stringSchema('Framing: wide, medium, close-up, ...'),
      camera: objectSchema('Camera move for the shot.', {type: stringSchema('pan, zoom, dolly, shake or static')}),
      action: stringSchema('What happens on screen.'),
      dialogue: {type: 'array', description: 'Lines: {character, line, at_frame}.', items: {type: 'object'}},
      sound: stringSchema('Music, effects and ambience notes.'),
      project: stringSchema('Project file that holds this shot.'),
      status: stringSchema('todo, animating, done.', {enum: ['todo', 'animating', 'done']}),
    }),
    (input) => {
      const {film} = session.film();
      return addShot(film, input);
    },
  );

  tool(
    'shot_update',
    'Change fields of a shot in the film plan.',
    objectSchema('The change.', {
      id: stringSchema('Shot id.'),
      patch: objectSchema('Fields to change.'),
    }, ['id', 'patch']),
    ({id, patch}) => {
      const {film} = session.film();
      return updateShot(film, id, patch);
    },
  );

  tool(
    'shot_remove',
    'Remove a shot from the film plan.',
    objectSchema('Which shot.', {id: stringSchema('Shot id.')}, ['id']),
    ({id}) => {
      const {film} = session.film();
      return removeShot(film, id);
    },
  );

  tool(
    'cast_add',
    'Add a cast member: the character, the figure that plays it and the style notes continuity checks.',
    objectSchema('The cast member.', {
      name: stringSchema('Character name.'),
      figure_type_id: integerSchema('Figure type id in the project.'),
      figure_file: stringSchema('A .stkz figure file that plays the character.'),
      style_notes: stringSchema('Colours, size and costume notes.'),
      color: stringSchema('Signature colour.'),
    }, ['name']),
    (input) => {
      const {film} = session.film();
      return addCast(film, input);
    },
  );

  tool(
    'cast_list',
    'The cast of the open film plan.',
    objectSchema('No arguments.'),
    () => {
      const {film} = session.film();
      return film.cast;
    },
  );

  tool(
    'caption_add',
    'Add a subtitle line, timed in frames or seconds.',
    objectSchema('The caption.', {
      text: stringSchema('The caption text.'),
      start_frame: integerSchema('First frame.'),
      end_frame: integerSchema('Last frame.'),
      start_seconds: numberSchema('Start in seconds.'),
      end_seconds: numberSchema('End in seconds.'),
    }, ['text']),
    (input) => {
      const {film} = session.film();
      return addCaption(film, input);
    },
  );

  tool(
    'caption_export_srt',
    'Export the captions as a SubRip (.srt) subtitle file and return the text.',
    objectSchema('Where to write.', {
      path: stringSchema('Optional output path; returns the text when omitted.'),
      fps: integerSchema('Frame rate used to time captions given in frames.'),
    }),
    ({path, fps}) => {
      const {film} = session.film();
      const srt = captionsToSrt(film.captions ?? [], {fps: fps ?? film.fps ?? 24});
      if (path) atomicWrite(session.path(path), Buffer.from(`${srt}\n`, 'utf8'));
      return {srt, written: path ? session.path(path) : null};
    },
  );

  tool(
    'continuity_check',
    'Before rendering: overlaps and gaps between shots, missing durations, dialogue from someone outside the cast.',
    objectSchema('No arguments.'),
    () => {
      const {film} = session.film();
      return continuityCheck(film);
    },
  );

  tool(
    'render_plan',
    'The render plan: one output per shot, with frame ranges, delivery settings and the caption file.',
    objectSchema('No arguments.'),
    () => {
      const {film} = session.film();
      return renderPlan(film);
    },
  );

  // ---- AI bridge -----------------------------------------------------------
  tool(
    'ai_status',
    'Whether an AI endpoint is configured for the bridge tools, and which model it names.',
    objectSchema('No arguments.'),
    () => (session.ai ? session.ai.status() : {configured: false, note: 'Start the server with --ai-config pointing at an endpoint configuration file.'}),
  );

  tool(
    'ai_complete',
    'Ask the configured AI endpoint for a completion (storyboards, inbetweens, dialogue). The key stays in the configuration file and is never returned.',
    objectSchema('The request.', {
      prompt: stringSchema('What to ask.'),
      system: stringSchema('Optional system instructions.'),
      json: {type: 'boolean', description: 'Ask for a JSON object back and parse it.'},
    }, ['prompt']),
    async ({prompt, system, json}) => {
      if (!session.ai) throw new Error('No AI endpoint is configured. Start the server with --ai-config.');
      return session.ai.complete(prompt, {system, json});
    },
  );

  return tools;
}

function projectSummary(session, name) {
  const {path, document} = session.project(name);
  return {path, ...sceneInfo(document)};
}
