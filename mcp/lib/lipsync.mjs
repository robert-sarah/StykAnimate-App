/**
 * Lip sync planning: turn a line of dialogue into a mouth-shape (viseme) track an
 * animator can key, with professional phoneme timing.
 *
 * This is a *timing* tool, not speech recognition: it estimates when each mouth
 * shape happens from the words themselves (about 2.5 words a second at rest, longer
 * vowels on stressed syllables), and gives a per-frame openness curve to animate the
 * mouth against. Real dialogue always wins: the animator shifts cues to the voice.
 */

const VISEMES = {
  AA: 'mouth wide open (ah)',
  E: 'teeth together, lips wide (ee, eh)',
  I: 'small opening, corners back (ih)',
  O: 'lips rounded (oh)',
  U: 'lips tight and rounded (oo)',
  MBP: 'lips closed (m, b, p)',
  FV: 'bottom lip under teeth (f, v)',
  L: 'tongue up (l, th)',
  S: 'teeth nearly closed (s, z, ch, j, sh)',
  REST: 'mouth at rest',
};

/** One word as its viseme sequence, from its spelling. */
export function wordVisemes(word) {
  const letters = String(word).toLowerCase().replace(/[^a-z']/g, '');
  if (!letters) return ['REST'];
  const visemes = [];
  const push = viseme => {
    if (visemes.at(-1) !== viseme) visemes.push(viseme);
  };
  for (const letter of letters) {
    if (/[a]/.test(letter)) push('AA');
    else if (/[e]/.test(letter)) push('E');
    else if (/[iy]/.test(letter)) push('I');
    else if (/[o]/.test(letter)) push('O');
    else if (/[u]/.test(letter)) push('U');
    else if (/[mbp]/.test(letter)) push('MBP');
    else if (/[fv]/.test(letter)) push('FV');
    else if (/[lth]/.test(letter)) push('L');
    else if (/[szcjqx]/.test(letter)) push('S');
    else if (/[w]/.test(letter)) push('U');
    else if (/[r]/.test(letter)) push('E');
    else if (/[gkn]/.test(letter)) push('AA');
    else if (/[d]/.test(letter)) push('L');
  }
  return visemes.length ? visemes : ['REST'];
}

/**
 * A dialogue line as a timed viseme track. Words are spaced at a speaking rate
 * (`words_per_minute`, default 150), each word gets its syllable-weighted duration,
 * and visemes share that window with openness values between 0 and 1.
 */
export function visemeTrack(line, {character = null, start_frame = 0, fps = 24, words_per_minute = 150} = {}) {
  const words = String(line).split(/\s+/).filter(Boolean);
  const framePerWord = (fps * 60) / (words_per_minute || 150);
  const cues = [];
  let cursor = start_frame;
  for (const word of words) {
    const syllables = Math.max(1, (word.toLowerCase().match(/[aeiouy]+/g) ?? []).length);
    const duration = framePerWord * (0.7 + 0.3 * syllables);
    const visemes = wordVisemes(word);
    const per = duration / visemes.length;
    visemes.forEach((viseme, index) => {
      cues.push({
        word,
        viseme,
        description: VISEMES[viseme],
        start_frame: Math.round(cursor + index * per),
        end_frame: Math.round(cursor + (index + 1) * per),
        open: viseme === 'AA' ? 1 : viseme === 'O' || viseme === 'U' ? 0.75 : viseme === 'MBP' ? 0 : 0.5,
      });
    });
    cursor += duration;
    // A short gap between words keeps the track readable and breathes like speech.
    cursor += framePerWord * 0.12;
  }
  return {
    character,
    line,
    start_frame: Math.round(start_frame),
    end_frame: Math.round(cursor),
    frames: Math.round(cursor - start_frame),
    cues,
  };
}

/** Every line of a shot as timed viseme tracks, ready to key. */
export function shotLipSync(shot, {fps = 24, start_frame = 0} = {}) {
  const tracks = [];
  let cursor = start_frame;
  for (const entry of shot.dialogue ?? []) {
    const track = visemeTrack(entry.line, {
      character: entry.character,
      start_frame: entry.at_frame ?? cursor,
      fps,
    });
    tracks.push(track);
    cursor = track.end_frame + Math.round(fps * 0.25);
  }
  return {shot: shot.id ?? null, tracks};
}

export function visemeCatalog() {
  return VISEMES;
}
