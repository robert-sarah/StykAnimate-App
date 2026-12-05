/**
 * Production scheduling: the calendar a film is actually made on.
 *
 * Animation is made over days and weeks, and a professional production tracks it
 * like a shoot: production days with capacity, shots assigned to days, estimates
 * that include revision passes, milestones (storyboard lock, animation lock, mix,
 * delivery) and buffer days for the things that slip. This module is that calendar:
 * it estimates how long each shot takes, plans days across working weeks, and
 * reports whether the film is on track.
 *
 * Dates are ISO `YYYY-MM-DD` and the arithmetic is plain UTC days: no locale, no
 * timezone surprises in a production document.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

const isoDay = date => new Date(date).toISOString().slice(0, 10);
const addDays = (date, days) => isoDay(new Date(new Date(`${date}T00:00:00Z`).getTime() + days * DAY_MS));
const weekdayOf = date => new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = Sunday
const weekdayName = date => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][weekdayOf(date)];

/** A new production calendar. `weekdays` are the working days (1-5 is Mon-Fri). */
export function newSchedule({
  title = 'Production',
  start_date = null,
  weekdays = [1, 2, 3, 4, 5],
  hours_per_day = 6,
  frames_per_hour = 24,
  revision_factor = 1.5,
  setup_minutes_per_shot = 20,
} = {}) {
  if (!weekdays.length || weekdays.some(day => !Number.isInteger(day) || day < 0 || day > 6)) {
    throw new Error('weekdays must be 0 (Sunday) to 6 (Saturday).');
  }
  if (hours_per_day <= 0 || frames_per_hour <= 0 || revision_factor < 1) {
    throw new Error('hours_per_day and frames_per_hour must be positive, revision_factor at least 1.');
  }
  return {
    version: 1,
    title,
    start_date: start_date ? isoDay(start_date) : isoDay(new Date()),
    weekdays: [...weekdays].sort(),
    hours_per_day,
    frames_per_hour,
    revision_factor,
    setup_minutes_per_shot,
    days: [],
    milestones: [],
  };
}

/**
 * How long a shot takes to animate: its frames at the production speed, plus setup,
 * plus lip sync per dialogue line, times the revision factor (a professional pass is
 * never one pass).
 */
export function estimateShot(shot, {frames_per_hour = 24, revision_factor = 1.5, setup_minutes_per_shot = 20} = {}) {
  const frames = Math.max(0, shot.duration_frames ?? 0);
  const animationHours = frames / (frames_per_hour || 24);
  const setupHours = (setup_minutes_per_shot ?? 20) / 60;
  const dialogueLines = (shot.dialogue ?? []).length;
  const lipSyncHours = dialogueLines * 0.25;
  const raw = animationHours + setupHours + lipSyncHours;
  const hours = raw * (revision_factor || 1.5);
  return {
    shot: shot.id,
    frames,
    animation_hours: Math.round(animationHours * 100) / 100,
    setup_hours: Math.round(setupHours * 100) / 100,
    lip_sync_hours: Math.round(lipSyncHours * 100) / 100,
    revision_factor: revision_factor || 1.5,
    hours: Math.round(hours * 100) / 100,
  };
}

/** The next working day of the schedule on or after `date`. */
export function nextWorkingDay(schedule, date) {
  let cursor = isoDay(date);
  for (let guard = 0; guard < 366; guard++) {
    if (schedule.weekdays.includes(weekdayOf(cursor))) return cursor;
    cursor = addDays(cursor, 1);
  }
  throw new Error('The schedule has no working days in a year.');
}

/** A production day: date, unit name, the shots assigned to it and its capacity. */
export function addDay(schedule, {date, unit = 'Animation', notes = '', capacity_hours = null} = {}) {
  const at = date ? isoDay(date) : (schedule.days.at(-1)
    ? nextWorkingDay(schedule, addDays(schedule.days.at(-1).date, 1))
    : nextWorkingDay(schedule, schedule.start_date));
  if (schedule.days.some(day => day.date === at)) throw new Error(`The schedule already has a day at ${at}.`);
  const day = {
    id: `D${schedule.days.length + 1}`,
    date: at,
    weekday: weekdayName(at),
    unit,
    capacity_hours: capacity_hours ?? schedule.hours_per_day,
    assigned: [],
    hours_planned: 0,
    notes,
  };
  schedule.days.push(day);
  schedule.days.sort((a, b) => a.date.localeCompare(b.date));
  return day;
}

/**
 * Plan the film across working days: shots fill days in film order until the day's
 * capacity is taken, then the next working day opens. A shot is never split across
 * days. Returns the plan with the estimate of every shot.
 */
export function planSchedule(film, schedule) {
  const estimates = [];
  // A shot already on a day stays there: planning again fills in what is new.
  const alreadyPlanned = new Set(schedule.days.flatMap(day => day.assigned));
  let day = null;
  for (const shot of [...(film.shots ?? [])].sort((a, b) => (a.start_frame ?? 0) - (b.start_frame ?? 0))) {
    const estimate = estimateShot(shot, schedule);
    if (alreadyPlanned.has(shot.id)) continue;
    estimates.push(estimate);
    if (!day) day = addDay(schedule, {});
    if (day.hours_planned + estimate.hours > day.capacity_hours && day.assigned.length) {
      day = addDay(schedule, {date: nextWorkingDay(schedule, addDays(day.date, 1))});
    }
    day.assigned.push(shot.id);
    day.hours_planned = Math.round((day.hours_planned + estimate.hours) * 100) / 100;
    const shotRow = (film.shots ?? []).find(candidate => candidate.id === shot.id);
    if (shotRow) shotRow.planned_day = day.id;
  }
  return {days: schedule.days, estimates};
}

/** Put one shot on one day by hand (after planSchedule has done the bulk of the work). */
export function assignShot(schedule, film, {shot_id, day_id}) {
  const day = schedule.days.find(candidate => candidate.id === day_id);
  if (!day) throw new Error(`No production day ${day_id} in the schedule.`);
  const shot = (film.shots ?? []).find(candidate => candidate.id === shot_id);
  if (!shot) throw new Error(`No shot ${shot_id} in the film.`);
  for (const other of schedule.days) {
    other.assigned = other.assigned.filter(id => id !== shot_id);
    other.hours_planned = Math.round(other.assigned.reduce((sum, id) => {
      const assigned = (film.shots ?? []).find(candidate => candidate.id === id);
      return sum + (assigned ? estimateShot(assigned, schedule).hours : 0);
    }, 0) * 100) / 100;
  }
  day.assigned.push(shot_id);
  day.hours_planned = Math.round(day.assigned.reduce((sum, id) => {
    const assigned = (film.shots ?? []).find(candidate => candidate.id === id);
    return sum + (assigned ? estimateShot(assigned, schedule).hours : 0);
  }, 0) * 100) / 100;
  shot.planned_day = day_id;
  return day;
}

/** The milestones of a production: the gates a film passes through. */
export function addMilestone(schedule, {name, date, depends_on = null}) {
  if (!name) throw new Error('A milestone needs a name.');
  const row = {
    id: `M${schedule.milestones.length + 1}`,
    name,
    date: date ? isoDay(date) : (schedule.days.at(-1)?.date ?? schedule.start_date),
    depends_on: depends_on ?? null,
  };
  schedule.milestones.push(row);
  return row;
}

/** The calendar as the sheet pinned in the studio: days, hours, shots and gates. */
export function scheduleSheet(schedule, film) {
  const shots = new Map((film?.shots ?? []).map(shot => [shot.id, shot]));
  const lines = [
    `${schedule.title} - production calendar`,
    `Start ${schedule.start_date} - working days ${schedule.weekdays.map(day => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day]).join(' ')} - ${schedule.hours_per_day}h/day at ${schedule.frames_per_hour} frames/hour`,
    '',
  ];
  let totalHours = 0;
  for (const day of schedule.days) {
    totalHours += day.hours_planned;
    lines.push(`${day.id}  ${day.date} (${day.weekday})  [${day.unit}]  ${day.hours_planned}h / ${day.capacity_hours}h${day.notes ? `  ${day.notes}` : ''}`);
    for (const id of day.assigned) {
      const shot = shots.get(id);
      const estimate = shot ? estimateShot(shot, schedule).hours : 0;
      lines.push(`    ${id}  ${shot?.title ?? ''}  ${shot?.duration_frames ?? '?'}f  ${estimate}h`);
    }
    if (!day.assigned.length) lines.push('    (no shots assigned)');
  }
  if (schedule.milestones.length) {
    lines.push('');
    lines.push('Milestones');
    for (const milestone of schedule.milestones) {
      lines.push(`  ${milestone.date}  ${milestone.name}${milestone.depends_on ? ` (after ${milestone.depends_on})` : ''}`);
    }
  }
  lines.push('');
  lines.push(`Total planned: ${Math.round(totalHours * 100) / 100}h across ${schedule.days.length} days.`);
  return lines.join('\n');
}

/** The same calendar as CSV, for a spreadsheet or a project tool. */
export function scheduleCsv(schedule, film) {
  const shots = new Map((film?.shots ?? []).map(shot => [shot.id, shot]));
  const rows = [['day_id', 'date', 'weekday', 'unit', 'shot_id', 'title', 'frames', 'hours', 'capacity_hours', 'day_hours_planned', 'notes']];
  for (const day of schedule.days) {
    if (!day.assigned.length) {
      rows.push([day.id, day.date, day.weekday, day.unit, '', '', '', '', day.capacity_hours, day.hours_planned, day.notes]);
      continue;
    }
    for (const id of day.assigned) {
      const shot = shots.get(id);
      rows.push([
        day.id, day.date, day.weekday, day.unit, id, shot?.title ?? '', shot?.duration_frames ?? '',
        shot ? estimateShot(shot, schedule).hours : '', day.capacity_hours, day.hours_planned, day.notes,
      ]);
    }
  }
  const quote = cell => {
    const text = String(cell ?? '');
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return rows.map(row => row.map(quote).join(',')).join('\n');
}

/** Where the production stands: planned, done, and whether the pace holds. */
export function scheduleStatus(schedule, film) {
  const shots = film?.shots ?? [];
  const assigned = new Set(schedule.days.flatMap(day => day.assigned));
  const done = shots.filter(shot => shot.status === 'done').length;
  const animating = shots.filter(shot => shot.status === 'animating').length;
  const unplanned = shots.filter(shot => !assigned.has(shot.id));
  const overloaded = schedule.days.filter(day => day.hours_planned > day.capacity_hours);
  const totalHours = schedule.days.reduce((sum, day) => sum + day.hours_planned, 0);
  const lastDay = schedule.days.at(-1)?.date ?? null;
  const delivery = schedule.milestones.find(milestone => /deliver|delivery|livraison/i.test(milestone.name));
  return {
    shots: shots.length,
    planned: assigned.size,
    unplanned: unplanned.map(shot => shot.id),
    animating,
    done,
    hours_planned: Math.round(totalHours * 100) / 100,
    days: schedule.days.length,
    last_day: lastDay,
    delivery_date: delivery?.date ?? null,
    overloaded_days: overloaded.map(day => day.id),
    on_track: unplanned.length === 0 && overloaded.length === 0 && done <= assigned.size,
  };
}
