/**
 * Storyboard export: the film plan as a printable SVG sheet, the thing a director
 * pins on the wall before anyone animates.
 *
 * Each shot gets a panel: a frame with the delivery aspect, a rough staging sketch
 * (stick figures on a horizon), the camera move drawn as a diagram, and the shot's
 * id, timing, action, dialogue and sound under it. Text is XML-escaped; the sheet
 * paginates at `columns × rows` panels a page.
 */

const escapeXml = text => String(text ?? '')
  .replace(/&/g, '\x26amp;')
  .replace(/</g, '\x26lt;')
  .replace(/>/g, '\x26gt;')
  .replace(/"/g, '\x26quot;');

const wrap = (text, width) => {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    if (line.length + word.length + 1 > width) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
};

/** A rough stick figure as SVG lines, used in a staging sketch. */
function stickFigure(x, y, scale, {facing = 1, pose = 'stand'} = {}) {
  const s = scale;
  const flip = facing >= 0 ? 1 : -1;
  const armAngle = pose === 'action' ? -0.9 : 0.35;
  const legAngle = pose === 'action' ? 0.55 : 0.22;
  return [
    `<circle cx="${x}" cy="${y - 6.2 * s}" r="${1.5 * s}" fill="none" stroke="#1a1a1a" stroke-width="${0.45 * s}"/>`,
    `<line x1="${x}" y1="${y - 4.7 * s}" x2="${x}" y2="${y}" stroke="#1a1a1a" stroke-width="${0.45 * s}"/>`,
    `<line x1="${x}" y1="${y - 3.9 * s}" x2="${x - flip * 2.4 * s * Math.cos(armAngle)}" y2="${y - 3.9 * s + 2.4 * s * Math.sin(armAngle)}" stroke="#1a1a1a" stroke-width="${0.45 * s}"/>`,
    `<line x1="${x}" y1="${y - 3.9 * s}" x2="${x + flip * 2.4 * s * Math.cos(armAngle)}" y2="${y - 3.9 * s + 2.4 * s * Math.sin(armAngle)}" stroke="#1a1a1a" stroke-width="${0.45 * s}"/>`,
    `<line x1="${x}" y1="${y}" x2="${x - flip * 2.6 * s * legAngle}" y2="${y + 3.6 * s}" stroke="#1a1a1a" stroke-width="${0.45 * s}"/>`,
    `<line x1="${x}" y1="${y}" x2="${x + flip * 2.6 * s * legAngle}" y2="${y + 3.6 * s}" stroke="#1a1a1a" stroke-width="${0.45 * s}"/>`,
  ].join('');
}

/** The camera-move diagram drawn in the corner of a panel. */
function cameraDiagram(move, x, y, size) {
  const kind = move?.type ?? 'static';
  const stroke = 'stroke="#b3261e" stroke-width="2" fill="none"';
  if (kind === 'pan') {
    return `<line x1="${x - size}" y1="${y}" x2="${x + size}" y2="${y}" ${stroke}/><polyline points="${x + size - 6},${y - 5} ${x + size},${y} ${x + size - 6},${y + 5}" ${stroke}/>`;
  }
  if (kind === 'zoom') {
    return `<rect x="${x - size}" y="${y - size * 0.7}" width="${size * 2}" height="${size * 1.4}" ${stroke}/><rect x="${x - size * 0.55}" y="${y - size * 0.38}" width="${size * 1.1}" height="${size * 0.76}" ${stroke}/>`;
  }
  if (kind === 'dolly') {
    return `<line x1="${x - size}" y1="${y + size * 0.5}" x2="${x + size}" y2="${y - size * 0.5}" ${stroke}/><polyline points="${x + size - 7},${y - size * 0.5} ${x + size},${y - size * 0.5} ${x + size},${y - size * 0.5 + 7}" ${stroke}/>`;
  }
  if (kind === 'shake') {
    return `<polyline points="${x - size},${y} ${x - size * 0.5},${y - size * 0.5} ${x},${y + size * 0.5} ${x + size * 0.5},${y - size * 0.5} ${x + size},${y}" ${stroke}/>`;
  }
  return `<rect x="${x - size * 0.6}" y="${y - size * 0.45}" width="${size * 1.2}" height="${size * 0.9}" ${stroke}/>`;
}

/** The staging sketch inside a panel: horizon, cast figures and the framing box. */
function staging(shot, cast, x, y, width, height) {
  const parts = [];
  parts.push(`<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="#eef3f8" stroke="#1a1a1a" stroke-width="1.5"/>`);
  const horizon = y + height * 0.68;
  parts.push(`<line x1="${x}" y1="${horizon}" x2="${x + width}" y2="${horizon}" stroke="#8aa0b4" stroke-width="1.2" stroke-dasharray="6 4"/>`);
  const characters = shot.dialogue?.map(line => line.character).filter(Boolean) ?? [];
  const castHere = cast.filter(member => characters.includes(member.name) || !characters.length);
  const players = (castHere.length ? castHere : [{name: 'figure'}]).slice(0, 3);
  players.forEach((member, i) => {
    const figureX = x + width * (0.3 + 0.2 * i);
    const scale = height / 22;
    const pose = (shot.action ?? '').length > 12 ? 'action' : 'stand';
    parts.push(stickFigure(figureX, horizon - 2, scale, {facing: i % 2 ? -1 : 1, pose}));
  });
  parts.push(cameraDiagram(shot.camera, x + width - 16, y + 16, 10));
  parts.push(`<text x="${x + 8}" y="${y + 18}" font-family="sans-serif" font-size="11" fill="#b3261e">${escapeXml((shot.framing || 'shot').toUpperCase())}</text>`);
  return parts.join('');
}

/**
 * The film plan as one or more SVG storyboard sheets. `columns` × `rows` panels a
 * page, each panel: staging sketch, camera diagram, shot id and timing, then the
 * action, dialogue and sound notes.
 */
export function storyboardSvg(film, {columns = 3, rows = 2, panelWidth = 360, panelHeight = 320} = {}) {
  const shots = [...(film.shots ?? [])].sort((a, b) => (a.start_frame ?? 0) - (b.start_frame ?? 0));
  const fps = film.fps || 24;
  const perPage = Math.max(1, columns * rows);
  const pages = [];
  for (let start = 0; start < shots.length; start += perPage) {
    pages.push(shots.slice(start, start + perPage));
  }
  if (!pages.length) pages.push([]);
  const margin = 24;
  const headerHeight = 64;
  const sheetWidth = margin * 2 + columns * panelWidth;
  const sheetHeight = margin * 2 + headerHeight + rows * panelHeight;

  return pages.map((pageShots, pageIndex) => {
    const parts = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetWidth}" height="${sheetHeight}" viewBox="0 0 ${sheetWidth} ${sheetHeight}">`,
      `<rect width="${sheetWidth}" height="${sheetHeight}" fill="#ffffff"/>`,
      `<text x="${margin}" y="${margin + 24}" font-family="sans-serif" font-size="22" font-weight="bold" fill="#111">${escapeXml(film.title ?? 'Storyboard')}</text>`,
      `<text x="${margin}" y="${margin + 46}" font-family="sans-serif" font-size="12" fill="#555">Storyboard — page ${pageIndex + 1} of ${pages.length} — ${shots.length} shots — ${fps} fps</text>`,
    ];
    pageShots.forEach((shot, index) => {
      const col = index % columns;
      const row = Math.floor(index / columns);
      const x = margin + col * panelWidth;
      const y = margin + headerHeight + row * panelHeight;
      const frameWidth = panelWidth - 24;
      const frameHeight = Math.round(frameWidth * 9 / 16);
      parts.push(staging(shot, film.cast ?? [], x, y, frameWidth, frameHeight));
      const seconds = ((shot.duration_frames ?? 0) / fps).toFixed(1);
      parts.push(`<text x="${x}" y="${y + frameHeight + 20}" font-family="sans-serif" font-size="13" font-weight="bold" fill="#111">${escapeXml(shot.id ?? '')} · ${escapeXml(shot.title ?? '')} · ${shot.duration_frames ?? 0}f (${seconds}s)</text>`);
      let lineY = y + frameHeight + 38;
      for (const line of wrap(shot.action, 52).slice(0, 3)) {
        parts.push(`<text x="${x}" y="${lineY}" font-family="sans-serif" font-size="11" fill="#333">${escapeXml(line)}</text>`);
        lineY += 14;
      }
      for (const entry of (shot.dialogue ?? []).slice(0, 3)) {
        parts.push(`<text x="${x}" y="${lineY}" font-family="sans-serif" font-size="11" font-style="italic" fill="#0b57d0">${escapeXml(entry.character)}: ${escapeXml(entry.line)}</text>`);
        lineY += 14;
      }
      if (shot.sound) {
        parts.push(`<text x="${x}" y="${lineY}" font-family="sans-serif" font-size="10" fill="#777">SFX: ${escapeXml(shot.sound)}</text>`);
      }
    });
    parts.push('</svg>');
    return parts.join('\n');
  });
}

/** The shot list as a production sheet (plain text): what the crew works from. */
export function shotListSheet(film) {
  const fps = film.fps || 24;
  const lines = [`${film.title ?? 'Film'} — shot list`, `${film.shots?.length ?? 0} shots at ${fps} fps`, ''];
  for (const shot of [...(film.shots ?? [])].sort((a, b) => (a.start_frame ?? 0) - (b.start_frame ?? 0))) {
    lines.push(`${shot.id ?? '?'}  ${shot.title ?? ''}  [${shot.framing || 'shot'}]`);
    lines.push(`    frames ${shot.start_frame ?? 0}-${(shot.start_frame ?? 0) + (shot.duration_frames ?? 0)} (${((shot.duration_frames ?? 0) / fps).toFixed(1)}s)  camera: ${shot.camera?.type ?? 'static'}  project: ${shot.project ?? '—'}`);
    if (shot.action) lines.push(`    action: ${shot.action}`);
    for (const entry of shot.dialogue ?? []) lines.push(`    ${entry.character}: ${entry.line}`);
    if (shot.sound) lines.push(`    sound: ${shot.sound}`);
    lines.push('');
  }
  return lines.join('\n');
}
