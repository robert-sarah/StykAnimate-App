/**
 * The film report: the numbers a director looks at before the final export —
 * length, shot count, average shot length, pacing, dialogue density and delivery
 * checklist — with plain-language notes on what to fix.
 *
 * These are the metrics film editors actually use. Average shot length (ASL) sets
 * the pace: under two seconds is montage, around three to eight is standard
 * storytelling, over ten is a long take that needs a reason. Dialogue density says
 * whether the film breathes.
 */

export function filmReport(film, {project = null} = {}) {
  const fps = film.fps || 24;
  const shots = [...(film.shots ?? [])].sort((a, b) => (a.start_frame ?? 0) - (b.start_frame ?? 0));
  const totalFrames = shots.reduce((sum, shot) => sum + (shot.duration_frames ?? 0), 0);
  const totalSeconds = totalFrames / fps;
  const asl = shots.length ? totalFrames / shots.length / fps : 0;
  const wordCount = shots.flatMap(shot => shot.dialogue ?? []).reduce((sum, line) => sum + String(line.line ?? '').split(/\s+/).filter(Boolean).length, 0);
  const wordsPerMinute = totalSeconds ? (wordCount / totalSeconds) * 60 : 0;
  const captionCoverage = film.captions?.length
    ? film.captions.reduce((sum, caption) => {
        const start = caption.start_frame ?? Math.round((caption.start_seconds ?? 0) * fps);
        const end = caption.end_frame ?? Math.round((caption.end_seconds ?? 0) * fps);
        return sum + Math.max(0, end - start);
      }, 0) / fps
    : 0;

  const pacing = asl < 2 ? 'montage' : asl <= 8 ? 'standard storytelling' : 'long takes';
  const notes = [];
  if (!shots.length) notes.push('The film has no shots yet: run screenplay_parse or shot_add.');
  if (asl && asl < 1.2 && shots.length > 10) {
    notes.push('The average shot is barely over a second: fine for a fight montage, rushed for a story.');
  }
  if (asl > 10) {
    notes.push('The average shot is a long take: keep it only if the staging carries it.');
  }
  if (wordsPerMinute > 170) {
    notes.push('The dialogue is dense (over 170 words a minute): trim lines or lengthen shots.');
  }
  if (wordCount > 0 && captionCoverage < (wordCount / 2.5)) {
    notes.push('Some dialogue has no captions yet: run caption_add for the lines viewers must read.');
  }
  if (!film.cast?.length) {
    notes.push('The cast is empty: name who plays whom so continuity_check can verify dialogue.');
  }
  const longest = shots.reduce((best, shot) => ((shot.duration_frames ?? 0) > (best?.duration_frames ?? 0) ? shot : best), null);

  return {
    film: film.title,
    length: {
      frames: totalFrames,
      seconds: Math.round(totalSeconds * 10) / 10,
      readable: `${Math.floor(totalSeconds / 60)}:${String(Math.round(totalSeconds % 60)).padStart(2, '0')}`,
    },
    shots: {
      count: shots.length,
      average_shot_length_seconds: Math.round(asl * 100) / 100,
      pacing,
      longest: longest ? {id: longest.id, frames: longest.duration_frames} : null,
    },
    dialogue: {
      words: wordCount,
      words_per_minute: Math.round(wordsPerMinute),
      lines: shots.flatMap(shot => shot.dialogue ?? []).length,
    },
    captions: {
      count: film.captions?.length ?? 0,
      covered_seconds: Math.round(captionCoverage * 10) / 10,
    },
    delivery: {
      canvas: film.canvas ?? null,
      fps,
      format: film.render?.format ?? null,
      shots_with_projects: shots.filter(shot => shot.project).length,
      shots_without_projects: shots.filter(shot => !shot.project).length,
    },
    project,
    notes,
    ready_to_render: notes.length === 0 && shots.length > 0,
  };
}

/**
 * The delivery presets a film is exported for. Each names a canvas, fps, format and
 * audio target; `render_plan` can use one, and a batch renderer keys its queue by
 * these names.
 */
export const DELIVERY_PRESETS = {
  film_1080p: {label: 'Film 1080p', width: 1920, height: 1080, fps: 24, format: 'mp4', loudness_lufs: -14},
  film_4k: {label: 'Film 4K', width: 3840, height: 2160, fps: 24, format: 'mp4', loudness_lufs: -14},
  cinema_scope: {label: 'Cinema scope', width: 1920, height: 816, fps: 24, format: 'mp4', loudness_lufs: -14},
  vertical: {label: 'Vertical (phones)', width: 1080, height: 1920, fps: 30, format: 'mp4', loudness_lufs: -14},
  square_social: {label: 'Square social', width: 1080, height: 1080, fps: 30, format: 'mp4', loudness_lufs: -14},
  gif_loop: {label: 'GIF loop', width: 960, height: 540, fps: 15, format: 'gif', loudness_lufs: null},
  webm_alpha: {label: 'WebM with transparency', width: 1920, height: 1080, fps: 24, format: 'webm', loudness_lufs: -14},
  png_frames: {label: 'PNG frames', width: 1920, height: 1080, fps: 24, format: 'png', loudness_lufs: null},
};

export function applyDeliveryPreset(film, presetName) {
  const preset = DELIVERY_PRESETS[presetName];
  if (!preset) throw new Error(`Unknown delivery preset: ${presetName}. Choose one of ${Object.keys(DELIVERY_PRESETS).join(', ')}.`);
  film.render = {
    width: preset.width,
    height: preset.height,
    fps: preset.fps,
    format: preset.format,
    loudness_lufs: preset.loudness_lufs,
    preset: presetName,
  };
  film.canvas = {width: preset.width, height: preset.height};
  film.fps = preset.fps;
  return film.render;
}
