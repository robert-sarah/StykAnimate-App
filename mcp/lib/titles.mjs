/**
 * Title cards, lower thirds and end credits: the typography layer of a film.
 *
 * A title card is plan data (text, placement, timing, fades) that the animator keys
 * as text figures or burns in at export. Placement respects the title-safe area of
 * the delivery canvas: text stays inside the middle 90%, so nothing is cut on a
 * phone or in a player's letterbox.
 */

const SAFE = 0.9;

/** One title card: text placement and timing inside the title-safe area. */
export function titleCard({title, subtitle = null, canvas = {width: 1920, height: 1080}, fps = 24, hold_frames = 72, fade_frames = 12, placement = 'center'}) {
  const {width, height} = canvas;
  const centerX = Math.round(width / 2);
  const centerY = Math.round(height / 2);
  const safe = {
    left: Math.round(width * (1 - SAFE) / 2),
    right: Math.round(width * (1 + SAFE) / 2),
    top: Math.round(height * (1 - SAFE) / 2),
    bottom: Math.round(height * (1 + SAFE) / 2),
  };
  const positions = {
    center: {title_y: centerY - Math.round(height * 0.04), subtitle_y: centerY + Math.round(height * 0.06), align: 'center'},
    top: {title_y: safe.top + Math.round(height * 0.12), subtitle_y: safe.top + Math.round(height * 0.2), align: 'center'},
    lower_third: {title_y: safe.bottom - Math.round(height * 0.12), subtitle_y: safe.bottom - Math.round(height * 0.05), align: 'left'},
  };
  const at = positions[placement] ?? positions.center;
  return {
    kind: 'title_card',
    text: title,
    subtitle,
    align: at.align,
    x: at.align === 'left' ? safe.left + Math.round(width * 0.05) : centerX,
    title_y: at.title_y,
    subtitle_y: at.subtitle_y,
    font_scale: Math.round(height * 0.09),
    subtitle_scale: Math.round(height * 0.045),
    safe_area: safe,
    timing: {
      fade_in_frames: fade_frames,
      hold_frames: hold_frames,
      fade_out_frames: fade_frames,
      total_frames: hold_frames + fade_frames * 2,
    },
    fades: {in: 'opacity 0→1', out: 'opacity 1→0'},
  };
}

/** End credits as a scrolling or card-per-page plan. */
export function creditsRoll({credits = [], canvas = {width: 1920, height: 1080}, fps = 24, style = 'cards', seconds_per_card = 3} = {}) {
  const entries = credits.map(credit => ({
    role: credit.role ?? credit[0] ?? '',
    name: credit.name ?? credit[1] ?? '',
    text: `${credit.role ?? credit[0] ?? ''} — ${credit.name ?? credit[1] ?? ''}`,
  }));
  const framePerCard = Math.round((seconds_per_card || 3) * (fps || 24));
  if (style === 'scroll') {
    return {
      kind: 'credits',
      style: 'scroll',
      entries,
      speed_px_per_frame: Math.round(canvas.height / ((fps || 24) * 12)),
      total_frames: Math.round(entries.length * framePerCard * 1.6) + Math.round((fps || 24) * 2),
      fade_out_frames: Math.round((fps || 24) * 1.5),
    };
  }
  return {
    kind: 'credits',
    style: 'cards',
    entries,
    frames_per_card: framePerCard,
    total_frames: framePerCard * entries.length,
  };
}

/** The captions a title card or credit block contributes to the subtitle track. */
export function titleCaptions(plan, {start_frame = 0, fps = 24} = {}) {
  const captions = [];
  if (plan.kind === 'title_card') {
    captions.push({
      start_frame,
      end_frame: start_frame + plan.timing.total_frames,
      text: plan.subtitle ? `${plan.text}\n${plan.subtitle}` : plan.text,
    });
    return captions;
  }
  let cursor = start_frame;
  for (const entry of plan.entries ?? []) {
    const end = plan.style === 'scroll' ? cursor + Math.round((fps || 24) * 2) : cursor + (plan.frames_per_card ?? Math.round((fps || 24) * 3));
    captions.push({start_frame: cursor, end_frame: end, text: entry.text});
    cursor = end;
  }
  return captions;
}
