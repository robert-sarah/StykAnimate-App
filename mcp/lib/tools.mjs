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
  removeShot, renderPlan, slug, updateShot,
} from './film.mjs';
import {PRESETS, PRESET_FRAMES, applyMotion, motionFrames, rigRoles} from './motion.mjs';
import {shotLipSync, visemeCatalog, visemeTrack} from './lipsync.mjs';
import {creditsRoll, titleCard, titleCaptions} from './titles.mjs';
import {DELIVERY_PRESETS, applyDeliveryPreset, filmReport} from './report.mjs';
import {shotListSheet, storyboardSvg} from './storyboard.mjs';
import {SCENE_TEMPLATES, sceneList, scenePlan, setShotScene} from './scenes.mjs';
import {STICKMAN_RIG, newProjectDocument} from './assembly.mjs';
import {addCue, adrSheet, cueSheet, cueSheetCsv, loudnessPlan, removeCue} from './sound.mjs';
import {
  CINEMA_MOVES, TRANSITIONS, applyCinematicCamera, applyTransition, cinematicCameraFrames,
  transitionPlan,
} from './cinema.mjs';
import {BEATS, scaffoldFilm} from './scaffold.mjs';
import {queueChecklist, queueScript, renderQueue} from './renderqueue.mjs';
import {conformFilm, conformRatio, retimeDocument, speedPlan} from './conform.mjs';
import {visualConsistency} from './consistency.mjs';
import {
  addDay, addMilestone, assignShot, estimateShot, newSchedule, planSchedule, scheduleCsv,
  scheduleSheet, scheduleStatus,
} from './schedule.mjs';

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
    this.schedules = new Map();
    this.activeSchedule = null;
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

  schedule() {
    if (!this.activeSchedule) throw new Error('No production calendar is open. Call schedule_new first.');
    return this.activeSchedule;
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

  // ---- Motion library -------------------------------------------------------
  tool(
    'motion_list',
    'The motion library: walk, run, idle, jump, punch, kick, wave, nod, shake_head, fall and fight_combo, with their cycle lengths.',
    objectSchema('No arguments.'),
    () => ({
      presets: PRESETS.map(name => ({name, cycle_frames: PRESET_FRAMES[name], preview: motionFrames(name, {count: 3})})),
      notes: 'Cycles repeat seamlessly; one-shots are staged with anticipation, action and follow-through. Angles are radians added to the figure base pose.',
    }),
  );

  tool(
    'rig_map',
    'How a figure type is mapped to animation roles (torso, head, arms, legs). Use the result as the rig argument of motion_apply.',
    objectSchema('Which figure.', {
      path: stringSchema('Optional project path.'),
      figure_type_id: integerSchema('Figure type id, from figure_list.'),
    }, ['figure_type_id']),
    ({path, figure_type_id}) => {
      const {document} = session.project(path);
      const type = (document.figure_types ?? []).find(candidate => candidate.figure_type_id === figure_type_id);
      if (!type) throw new Error(`No figure type ${figure_type_id} in this project.`);
      return {figure_type_id, name: type.name, rig: rigRoles(type)};
    },
  );

  tool(
    'motion_apply',
    'Animate a figure with a motion preset from the library: it inserts the preset keyframes starting at a keyframe. Cycles give one cycle; pass count for more frames.',
    objectSchema('The motion.', {
      path: stringSchema('Optional project path.'),
      unique_id: integerSchema('Figure instance id, from object_list.'),
      keyframe: integerSchema('Keyframe to start the motion at.'),
      preset: stringSchema('Preset name, from motion_list.', {enum: PRESETS}),
      count: integerSchema('Frames of motion; the preset default when omitted.'),
      strength: numberSchema('Scales every angle and travel.'),
      stride: numberSchema('Scales travel only (walk and run distance).'),
      rig: objectSchema('Role to segment-index map; the guessed rig when omitted.', {
        torso: integerSchema('Segment index for the torso.'),
        head: integerSchema('Segment index for the head.'),
        arm_l: integerSchema('Left upper arm.'),
        forearm_l: integerSchema('Left forearm.'),
        arm_r: integerSchema('Right upper arm.'),
        forearm_r: integerSchema('Right forearm.'),
        leg_l: integerSchema('Left thigh.'),
        shin_l: integerSchema('Left shin.'),
        leg_r: integerSchema('Right thigh.'),
        shin_r: integerSchema('Right shin.'),
      }),
    }, ['unique_id', 'keyframe', 'preset']),
    ({path, unique_id, keyframe, preset, count, strength, stride, rig}) => {
      const {document} = session.project(path);
      return applyMotion(
        document,
        {uniqueId: unique_id, keyframeIndex: keyframe, preset, count, strength, stride, rig},
        {getPose, setPose, insertKeyframe},
      );
    },
  );

  // ---- Dialogue and lip sync -----------------------------------------------
  tool(
    'lipsync_line',
    'A line of dialogue as a timed viseme track (mouth shapes with frames and openness) to key the mouth against.',
    objectSchema('The line.', {
      line: stringSchema('The spoken line.'),
      character: stringSchema('Who speaks.'),
      start_frame: integerSchema('Frame the line starts at.'),
      fps: integerSchema('Frame rate for the timing.'),
      words_per_minute: integerSchema('Speaking rate; 150 is conversational.'),
    }, ['line']),
    ({line, character, start_frame, fps, words_per_minute}) =>
      visemeTrack(line, {character, start_frame, fps, words_per_minute}),
  );

  tool(
    'lipsync_shot',
    'Every line of a shot as timed viseme tracks, in order, with the pauses between lines.',
    objectSchema('Which shot.', {
      shot_id: stringSchema('Shot id in the film plan.'),
      start_frame: integerSchema('Frame the shot dialogue starts at.'),
      fps: integerSchema('Frame rate for the timing.'),
    }, ['shot_id']),
    ({shot_id, start_frame, fps}) => {
      const {film} = session.film();
      const shot = film.shots.find(candidate => candidate.id === shot_id);
      if (!shot) throw new Error(`No shot ${shot_id} in the plan.`);
      return shotLipSync(shot, {fps: fps ?? film.fps ?? 24, start_frame: start_frame ?? 0});
    },
  );

  tool(
    'lipsync_visemes',
    'The viseme catalog the lip sync uses, with what each mouth shape looks like.',
    objectSchema('No arguments.'),
    () => visemeCatalog(),
  );

  // ---- Titles, credits and the film report --------------------------------
  tool(
    'title_card',
    'A title card plan: text placement inside the title-safe area, font scale and fade timing. Feed it to title_captions for subtitles.',
    objectSchema('The title.', {
      title: stringSchema('The main title.'),
      subtitle: stringSchema('The subtitle or episode line.'),
      placement: stringSchema('Placement on the canvas.', {enum: ['center', 'top', 'lower_third']}),
      hold_frames: integerSchema('How long the card holds.'),
      fade_frames: integerSchema('Length of each fade.'),
      width: integerSchema('Delivery canvas width.'),
      height: integerSchema('Delivery canvas height.'),
      fps: integerSchema('Frame rate.'),
    }, ['title']),
    ({title, subtitle, placement, hold_frames, fade_frames, width, height, fps}) =>
      titleCard({
        title,
        subtitle,
        placement,
        hold_frames,
        fade_frames,
        fps,
        canvas: {width: width ?? 1920, height: height ?? 1080},
      }),
  );

  tool(
    'credits_roll',
    'An end-credits plan: cards or a scrolling roll, with role/name entries and timing.',
    objectSchema('The credits.', {
      credits: {type: 'array', description: 'Entries: {role, name}.', items: {type: 'object'}},
      style: stringSchema('cards or scroll.', {enum: ['cards', 'scroll']}),
      seconds_per_card: numberSchema('How long each credit card shows.'),
      width: integerSchema('Delivery canvas width.'),
      height: integerSchema('Delivery canvas height.'),
      fps: integerSchema('Frame rate.'),
    }, ['credits']),
    ({credits, style, seconds_per_card, width, height, fps}) =>
      creditsRoll({credits, style, seconds_per_card, fps, canvas: {width: width ?? 1920, height: height ?? 1080}}),
  );

  tool(
    'title_captions',
    'Subtitle entries from a title card or credits plan, ready for caption_export_srt.',
    objectSchema('The plan.', {
      plan: objectSchema('A title_card or credits_roll result.'),
      start_frame: integerSchema('Frame the titles start at.'),
      fps: integerSchema('Frame rate.'),
    }, ['plan']),
    ({plan, start_frame, fps}) => titleCaptions(plan, {start_frame, fps}),
  );

  tool(
    'film_report',
    'The director numbers before export: length, shot count, average shot length, pacing, dialogue density, caption coverage and what to fix.',
    objectSchema('No arguments.'),
    () => {
      const {film} = session.film();
      return filmReport(film, {project: session.activeProject});
    },
  );

  tool(
    'delivery_presets',
    'The delivery presets a film can be mastered for: film 1080p, 4K, cinema scope, vertical, social, GIF loop, WebM alpha, PNG frames.',
    objectSchema('No arguments.'),
    () => DELIVERY_PRESETS,
  );

  tool(
    'delivery_set',
    'Master the film for a delivery preset: canvas, fps, format and loudness target go into the render plan.',
    objectSchema('Which preset.', {
      preset: stringSchema('Preset name, from delivery_presets.', {enum: Object.keys(DELIVERY_PRESETS)}),
    }, ['preset']),
    ({preset}) => {
      const {film} = session.film();
      return {preset, render: applyDeliveryPreset(film, preset)};
    },
  );

  // ---- Storyboards and assembly -------------------------------------------
  tool(
    'storyboard_svg',
    'The film plan as a printable storyboard sheet (SVG): each shot gets a staging sketch, camera diagram, timing, action and dialogue. Writes the page files and returns their paths.',
    objectSchema('Where to write.', {
      path: stringSchema('Output path; numbered pages come from it when the film needs more than one.'),
      columns: integerSchema('Panels per row, 3 by default.'),
      rows: integerSchema('Rows per page, 2 by default.'),
    }),
    ({path, columns, rows}) => {
      const {film} = session.film();
      const pages = storyboardSvg(film, {columns, rows});
      const base = path ? session.path(path) : session.path(`${slug(film.title)}.storyboard.svg`);
      const written = pages.map((svg, index) => {
        const target = pages.length === 1 ? base : base.replace(/\.svg$/, '') + `-page${index + 1}.svg`;
        atomicWrite(target, Buffer.from(svg, 'utf8'));
        return target;
      });
      return {pages: written, shots: film.shots?.length ?? 0};
    },
  );

  tool(
    'shot_list_sheet',
    'The production shot list as plain text: ids, framing, frame ranges, camera, action, dialogue and sound, in shooting order.',
    objectSchema('No arguments.'),
    () => {
      const {film} = session.film();
      return shotListSheet(film);
    },
  );

  tool(
    'scene_list',
    'Scene templates for backgrounds: rooftop, street, forest, orbit, interior and stage, with their mood, layers and props.',
    objectSchema('No arguments.'),
    () => sceneList(),
  );

  tool(
    'scene_plan',
    'A scene template as a placement plan: layer rectangles with parallax, palette, prop anchors and lighting notes for the delivery canvas.',
    objectSchema('Which scene.', {
      template: stringSchema('Template id, from scene_list.', {enum: Object.keys(SCENE_TEMPLATES)}),
      width: integerSchema('Canvas width.'),
      height: integerSchema('Canvas height.'),
      flip: {type: 'boolean', description: 'Mirror the parallax (the scene faces the other way).'},
    }, ['template']),
    ({template, width, height, flip}) => scenePlan(template, {width, height, flip}),
  );

  tool(
    'scene_set_shot',
    'Attach a scene template to a shot of the film plan.',
    objectSchema('Which shot and scene.', {
      shot_id: stringSchema('Shot id.'),
      template: stringSchema('Template id, from scene_list.'),
    }, ['shot_id', 'template']),
    ({shot_id, template}) => {
      const {film} = session.film();
      return setShotScene(film, shot_id, template);
    },
  );

  tool(
    'project_generate',
    'Generate a ready-to-animate project file for a shot: delivery canvas and fps, a ten-joint stickman per cast member standing on the stage, and a held first keyframe. Writes the .styk file, opens it and returns the rig roles for motion_apply.',
    objectSchema('The shot to stage.', {
      shot_id: stringSchema('Shot id in the film plan.'),
      path: stringSchema('Where to write the project; a name derived from the film and shot when omitted.'),
      width: integerSchema('Canvas width; the delivery width when omitted.'),
      height: integerSchema('Canvas height; the delivery height when omitted.'),
      fps: integerSchema('Frame rate; the film fps when omitted.'),
    }, ['shot_id']),
    ({shot_id, path, width, height, fps}) => {
      const {film} = session.film();
      const shot = film.shots.find(candidate => candidate.id === shot_id);
      if (!shot) throw new Error(`No shot ${shot_id} in the plan.`);
      const delivery = film.render ?? {};
      const document = newProjectDocument({
        title: `${film.title} — ${shot.id}`,
        canvas: {width: width ?? delivery.width ?? 1920, height: height ?? delivery.height ?? 1080},
        fps: fps ?? film.fps ?? 24,
        cast: film.cast ?? [],
        scene: shot.scene_template ?? null,
        hold_ticks: shot.duration_frames ?? 24,
      });
      const target = path
        ? session.path(path)
        : session.path(`${slug(film.title)}-${slug(shot.id)}.styk`);
      atomicWrite(target, encodeContainer(document, 'styk'));
      session.documents.set(target, document);
      session.activeProject = target;
      shot.project = target;
      return {path: target, shot: shot.id, figures: (film.cast ?? []).length || 1, rig: STICKMAN_RIG};
    },
  );

  // ---- Sound and cinematography -------------------------------------------
  tool(
    'sound_cue_add',
    'Add a sound cue to the mix plan: music, sfx, vo or ambience, with its frame range, level and notes.',
    objectSchema('The cue.', {
      type: stringSchema('Cue kind.', {enum: ['music', 'sfx', 'vo', 'ambience']}),
      name: stringSchema('What it is called on the sheet.'),
      shot_id: stringSchema('Shot it belongs to; it takes the shot frame range when no range is given.'),
      start_frame: integerSchema('First frame.'),
      end_frame: integerSchema('Last frame.'),
      gain_db: numberSchema('Level in dB; a default per kind when omitted.'),
      notes: stringSchema('Mix notes.'),
    }, ['type', 'name']),
    (input) => {
      const {film} = session.film();
      return addCue(film, input);
    },
  );

  tool(
    'sound_cue_remove',
    'Remove a sound cue from the mix plan.',
    objectSchema('Which cue.', {id: stringSchema('Cue id.')}, ['id']),
    ({id}) => {
      const {film} = session.film();
      return removeCue(film, id);
    },
  );

  tool(
    'sound_cue_sheet',
    'The mix cue sheet as text: timecodes, cue kinds, levels, shots and notes in playing order.',
    objectSchema('No arguments.'),
    () => {
      const {film} = session.film();
      return cueSheet(film);
    },
  );

  tool(
    'sound_cue_csv',
    'The cue sheet as CSV for a spreadsheet or a DAW; writes the file when a path is given.',
    objectSchema('Where to write.', {path: stringSchema('Optional output path.')}),
    ({path}) => {
      const {film} = session.film();
      const csv = cueSheetCsv(film);
      if (path) atomicWrite(session.path(path), Buffer.from(`${csv}\n`, 'utf8'));
      return {csv, written: path ? session.path(path) : null};
    },
  );

  tool(
    'adr_sheet',
    'The dialogue recording sheet: every line with its shot, its length and a take box for the booth.',
    objectSchema('No arguments.'),
    () => {
      const {film} = session.film();
      return adrSheet(film);
    },
  );

  tool(
    'loudness_plan',
    'The mix levels: delivery loudness target, how voice, music, ambience and effects relate, and the rules that keep dialogue intelligible.',
    objectSchema('No arguments.'),
    () => {
      const {film} = session.film();
      return loudnessPlan(film);
    },
  );

  tool(
    'cinema_moves',
    'The cinema camera moves: push in, pull back, crane up and down, whip pan, handheld, dutch roll and dolly zoom, with sample frames.',
    objectSchema('No arguments.'),
    () => ({
      moves: CINEMA_MOVES.map(name => ({name, preview: cinematicCameraFrames(name, {count: 3})})),
      notes: 'Lay one across a tick range with cinema_camera. Handheld and whips want a short range; cranes want a long one.',
    }),
  );

  tool(
    'cinema_camera',
    'Lay a cinema camera move across the keyframes in a tick range.',
    objectSchema('The move and range.', {
      move: stringSchema('Move name, from cinema_moves.', {enum: CINEMA_MOVES}),
      from_tick: integerSchema('First tick of the move.'),
      to_tick: integerSchema('Last tick of the move.'),
      strength: numberSchema('Scales the whole gesture.'),
    }, ['move']),
    ({move, from_tick, to_tick, strength}) => {
      const {document} = session.project();
      return applyCinematicCamera(
        document, move,
        {fromTick: from_tick ?? 0, toTick: to_tick ?? null, strength: strength ?? 1},
        {timeline, getCamera, setCamera},
      );
    },
  );

  tool(
    'transition_list',
    'The transitions a film can cut with: cut, fade to black or white, dissolve and whip — what each runs and what happens in the edit.',
    objectSchema('No arguments.'),
    ({fps}) => TRANSITIONS.map(type => transitionPlan(type, {fps})),
  );

  tool(
    'transition_apply',
    'Key a fade at the head, the tail or both ends of the project (figure opacity ramps). Cuts, dissolves and whips return the edit plan instead.',
    objectSchema('The transition.', {
      type: stringSchema('Transition kind.', {enum: TRANSITIONS}),
      frames: integerSchema('How long the transition runs.'),
      color: stringSchema('The background the fade happens against.', {enum: ['black', 'white']}),
      where: stringSchema('Where to key it.', {enum: ['in', 'out', 'both']}),
    }, ['type']),
    ({type, frames, color, where}) => {
      const {document} = session.project();
      return applyTransition(
        document, type,
        {frames: frames ?? 12, color: color ?? 'black', where: where ?? 'both'},
        {insertKeyframe, setPose, getPose, timeline},
      );
    },
  );

  // ---- Scaffolding and rendering ------------------------------------------
  tool(
    'beat_list',
    'The story beats a scaffold composes from: arrival, meeting, confrontation, chase, fall and resolution — with their staging, camera, motion and dialogue.',
    objectSchema('No arguments.'),
    () => Object.entries(BEATS).map(([id, beat]) => ({
      id,
      title: beat.title,
      framing: beat.framing,
      camera: beat.camera,
      action: beat.action,
      motion: beat.motion,
      duration_frames: beat.duration_frames,
    })),
  );

  tool(
    'film_scaffold',
    'Generate a complete, animatable short film in one call: title card, story beats with motion keyed into a project per shot, dialogue with captions, sound cues and end credits. Every part is then editable with the other tools.',
    objectSchema('The film to scaffold.', {
      title: stringSchema('Film title.'),
      fps: integerSchema('Frame rate.'),
      width: integerSchema('Canvas width.'),
      height: integerSchema('Canvas height.'),
      cast_names: {type: 'array', items: stringSchema('Character name.'), description: 'Who is in it; two names by default.'},
      beats: {type: 'array', items: stringSchema('Beat id, from beat_list.'), description: 'The story beats in order.'},
      title_card_frames: integerSchema('How long the title card holds.'),
      credits_seconds: numberSchema('How long the credits run.'),
      write_projects: {type: 'boolean', description: 'Write the generated .styk project per shot to disk (true by default).'},
    }),
    ({title, fps, width, height, cast_names, beats, title_card_frames, credits_seconds, write_projects}) => {
      const {film, documents, frames} = scaffoldFilm({
        title,
        fps,
        canvas: {width: width ?? 1920, height: height ?? 1080},
        castNames: cast_names,
        beats,
        titleCardFrames: title_card_frames,
        creditsSeconds: credits_seconds,
      });
      const path = session.path(`${slug(film.title)}.film.json`);
      session.films.set(path, film);
      session.activeFilm = {path, film};
      const written = [];
      if (write_projects !== false) {
        for (const [shotId, document] of documents) {
          const target = session.path(`${slug(film.title)}-${slug(shotId)}.styk`);
          atomicWrite(target, encodeContainer(document, 'styk'));
          const shot = film.shots.find(candidate => candidate.id === shotId);
          if (shot) shot.project = target;
          session.documents.set(target, document);
          written.push(target);
        }
      }
      atomicWrite(path, Buffer.from(`${JSON.stringify(film, null, 2)}\n`, 'utf8'));
      return {
        film_plan: path,
        projects: written,
        shots: film.shots.length,
        frames,
        captions: film.captions.length,
        cues: film.cues.length,
      };
    },
  );

  tool(
    'render_queue',
    'The film as a render queue: one export entry per shot with its project, tick range, delivery size and output folder, plus the totals.',
    objectSchema('No arguments.'),
    () => {
      const {film} = session.film();
      return renderQueue(film);
    },
  );

  tool(
    'render_script',
    'The render queue as a runnable shell script (styk export per shot, stopping at the first failure). Writes it to a file when a path is given.',
    objectSchema('The script.', {
      path: stringSchema('Optional output path for the script.'),
      styk_path: stringSchema('Path of the styk binary (build it with cargo run -p styk-cli).'),
      cpu: {type: 'boolean', description: 'Rasterize on the CPU (for machines without a GPU).'},
      verify: integerSchema('Repeat each range N times and report frames that differ.'),
    }),
    ({path, styk_path, cpu, verify}) => {
      const {film} = session.film();
      const script = queueScript(renderQueue(film), {
        stykPath: styk_path ?? 'styk',
        cpu: cpu ?? false,
        verify: verify ?? null,
      });
      if (path) atomicWrite(session.path(path), Buffer.from(`${script}\n`, 'utf8'));
      return {script, written: path ? session.path(path) : null};
    },
  );

  tool(
    'render_checklist',
    'What must be true before a night render: every shot has a project, the sound plan is placed, the captions exist.',
    objectSchema('No arguments.'),
    () => {
      const {film} = session.film();
      return queueChecklist(film, renderQueue(film));
    },
  );

  // ---- Conform, retiming and continuity -----------------------------------
  tool(
    'conform_plan',
    'Take the film plan to another frame rate (25, 30, 23.976, ...): every frame number of shots, captions and sound cues is scaled, and the wall-clock length stays the same. Nothing is changed until conform_apply or film_save.',
    objectSchema('The target rate.', {
      fps: numberSchema('The new frame rate.'),
      from_fps: numberSchema('The rate the plan is in now; the film fps when omitted.'),
    }, ['fps']),
    ({fps, from_fps}) => {
      const {film} = session.film();
      const {film: conformed, ratio, from_fps: from, to_fps: to} = conformFilm(film, {fps, from_fps});
      return {ratio, from_fps: from, to_fps: to, conformed_preview: {shots: conformed.shots, captions: conformed.captions, cues: conformed.cues}};
    },
  );

  tool(
    'conform_apply',
    'Conform the open film plan to another frame rate in place (the inverse of conform_plan; run film_save to keep it).',
    objectSchema('The target rate.', {
      fps: numberSchema('The new frame rate.'),
      from_fps: numberSchema('The rate the plan is in now; the film fps when omitted.'),
    }, ['fps']),
    ({fps, from_fps}) => {
      const {film} = session.film();
      const {film: conformed, ratio, from_fps: from, to_fps: to} = conformFilm(film, {fps, from_fps});
      // Replace the plan's contents in place so the session keeps pointing at it.
      for (const key of Object.keys(film)) delete film[key];
      Object.assign(film, conformed);
      return {ratio, from_fps: from, to_fps: to, fps: film.fps, shots: film.shots.length};
    },
  );

  tool(
    'speed_plan',
    'Slow a shot down or speed it up: the new frame count and what to do inside the project (more inbetweens for slow motion, fewer frames for fast).',
    objectSchema('The shot and speed.', {
      shot_id: stringSchema('Shot id in the film plan.'),
      speed: numberSchema('0.5 is half speed (slow motion), 2 is twice as fast.'),
      fps: integerSchema('Frame rate for the seconds in the plan.'),
    }, ['shot_id', 'speed']),
    ({shot_id, speed, fps}) => {
      const {film} = session.film();
      const shot = film.shots.find(candidate => candidate.id === shot_id);
      if (!shot) throw new Error(`No shot ${shot_id} in the plan.`);
      return speedPlan(shot, {speed, fps: fps ?? film.fps ?? 24});
    },
  );

  tool(
    'retime_project',
    'Stretch or compress the open project\'s timing: every keyframe\'s ticks are scaled (0.5 = half speed, twice as long).',
    objectSchema('The speed.', {
      path: stringSchema('Optional project path.'),
      speed: numberSchema('0.5 is half speed (longer), 2 is twice as fast (shorter).'),
    }, ['speed']),
    ({path, speed}) => {
      const {document} = session.project(path);
      return retimeDocument(document, {speed});
    },
  );

  tool(
    'consistency_check',
    'Visual continuity across the open projects: canvas and rate match the delivery, figure colours and names hold between shots, project lengths match the plan, cameras are possible.',
    objectSchema('Which projects to compare.', {
      shot_ids: {type: 'array', items: stringSchema('Shot id.'), description: 'Shots to check; every open project when omitted.'},
    }),
    ({shot_ids}) => {
      const {film} = session.film();
      const documents = new Map();
      for (const shot of film.shots ?? []) {
        if (shot_ids && !shot_ids.includes(shot.id)) continue;
        if (shot.project && session.documents.has(shot.project)) {
          documents.set(shot.id, session.documents.get(shot.project));
        }
      }
      return visualConsistency(film, documents);
    },
  );

  tool(
    'conform_ratio',
    'What a frame-rate change does to frame numbers: the exact ratio and the rounding story.',
    objectSchema('The two rates.', {
      from_fps: numberSchema('The rate the film is in.'),
      to_fps: numberSchema('The rate to move to.'),
    }, ['from_fps', 'to_fps']),
    ({from_fps, to_fps}) => conformRatio(from_fps, to_fps),
  );

  // ---- Production scheduling ----------------------------------------------
  tool(
    'schedule_new',
    'Open a production calendar: working days, hours per day, animation speed and the revision factor every estimate carries.',
    objectSchema('The calendar.', {
      title: stringSchema('Production title.'),
      start_date: stringSchema('First day, YYYY-MM-DD.'),
      weekdays: {type: 'array', items: integerSchema('0 (Sunday) to 6 (Saturday).'), description: 'The working days; Monday to Friday by default.'},
      hours_per_day: numberSchema('Capacity of a production day.'),
      frames_per_hour: numberSchema('Animation speed.'),
      revision_factor: numberSchema('How much a revision pass adds (1.5 by default).'),
      setup_minutes_per_shot: integerSchema('Setup time per shot.'),
    }),
    (options) => {
      const schedule = newSchedule(options);
      session.schedules.set(schedule.title, schedule);
      session.activeSchedule = schedule;
      return schedule;
    },
  );

  tool(
    'schedule_estimate',
    'How long one shot takes to animate: frames, setup, lip sync and the revision pass.',
    objectSchema('Which shot.', {shot_id: stringSchema('Shot id in the film plan.')}, ['shot_id']),
    ({shot_id}) => {
      const {film} = session.film();
      const shot = film.shots.find(candidate => candidate.id === shot_id);
      if (!shot) throw new Error(`No shot ${shot_id} in the plan.`);
      return estimateShot(shot, session.schedule());
    },
  );

  tool(
    'schedule_plan',
    'Plan every unplanned shot across working days: days fill in film order, a shot is never split, and a shot too long for a day is flagged as an overload.',
    objectSchema('No arguments.'),
    () => {
      const {film} = session.film();
      return planSchedule(film, session.schedule());
    },
  );

  tool(
    'schedule_add_day',
    'Add a production day by hand (a reshoot day, a buffer day, a day for sound).',
    objectSchema('The day.', {
      date: stringSchema('YYYY-MM-DD; the next working day when omitted.'),
      unit: stringSchema('What the day is for: Animation, Storyboard, Sound, Buffer...'),
      notes: stringSchema('Day notes.'),
      capacity_hours: numberSchema('Hours available that day.'),
    }),
    (options) => addDay(session.schedule(), options),
  );

  tool(
    'schedule_assign',
    'Put one shot on one production day; it leaves the day it was on.',
    objectSchema('The assignment.', {
      shot_id: stringSchema('Shot id.'),
      day_id: stringSchema('Day id, e.g. D2.'),
    }, ['shot_id', 'day_id']),
    ({shot_id, day_id}) => {
      const {film} = session.film();
      return assignShot(session.schedule(), film, {shot_id, day_id});
    },
  );

  tool(
    'schedule_add_milestone',
    'Add a gate to the production: storyboard lock, animation lock, sound mix, delivery.',
    objectSchema('The milestone.', {
      name: stringSchema('What the gate is called.'),
      date: stringSchema('YYYY-MM-DD.'),
      depends_on: stringSchema('What must finish first.'),
    }, ['name']),
    (options) => addMilestone(session.schedule(), options),
  );

  tool(
    'schedule_sheet',
    'The production calendar as the sheet pinned in the studio: days, hours, assigned shots and milestones.',
    objectSchema('No arguments.'),
    () => {
      const {film} = session.film();
      return scheduleSheet(session.schedule(), film);
    },
  );

  tool(
    'schedule_csv',
    'The calendar as CSV for a spreadsheet or a project tool; writes the file when a path is given.',
    objectSchema('Where to write.', {path: stringSchema('Optional output path.')}),
    ({path}) => {
      const {film} = session.film();
      const csv = scheduleCsv(session.schedule(), film);
      if (path) atomicWrite(session.path(path), Buffer.from(`${csv}\n`, 'utf8'));
      return {csv, written: path ? session.path(path) : null};
    },
  );

  tool(
    'schedule_status',
    'Where the production stands: shots planned and done, hours, the last day, the delivery date and whether it is on track.',
    objectSchema('No arguments.'),
    () => {
      const {film} = session.film();
      return scheduleStatus(session.schedule(), film);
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
