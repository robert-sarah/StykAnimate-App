import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  addDay, addMilestone, assignShot, estimateShot, newSchedule, nextWorkingDay,
  planSchedule, scheduleCsv, scheduleSheet, scheduleStatus,
} from '../lib/schedule.mjs';
import {addShot, newFilm} from '../lib/film.mjs';

const plannedFilm = () => {
  const film = newFilm({title: 'Rooftop', fps: 24});
  addShot(film, {id: 'SH1', title: 'Arrival', start_frame: 0, duration_frames: 96, dialogue: [{character: 'A', line: 'Hi'}]});
  addShot(film, {id: 'SH2', title: 'The fall', start_frame: 96, duration_frames: 96});
  addShot(film, {id: 'SH3', title: 'Credits', start_frame: 192, duration_frames: 48});
  return film;
};

test('a schedule knows its working days and its pace', () => {
  const schedule = newSchedule({title: 'Rooftop', start_date: '2026-12-07', hours_per_day: 6, frames_per_hour: 24});
  assert.equal(schedule.start_date, '2026-12-07');
  assert.deepEqual(schedule.weekdays, [1, 2, 3, 4, 5]);
  assert.equal(nextWorkingDay(schedule, '2026-12-07'), '2026-12-07', 'Monday is a working day');
  assert.equal(nextWorkingDay(schedule, '2026-12-12'), '2026-12-14', 'Saturday rolls to Monday');
  assert.throws(() => newSchedule({weekdays: [9]}), /weekdays/);
  assert.throws(() => newSchedule({hours_per_day: 0}), /positive/);
});

test('a shot estimate includes setup, lip sync and the revision pass', () => {
  const shot = {id: 'SH1', duration_frames: 96, dialogue: [{character: 'A', line: 'Hi'}]};
  const estimate = estimateShot(shot, {frames_per_hour: 24, revision_factor: 1.5, setup_minutes_per_shot: 20});
  // 96/24 = 4h animation + 0.33h setup + 0.25h lip sync = 4.58h raw, x1.5 = 6.88h.
  assert.equal(estimate.frames, 96);
  assert.equal(estimate.animation_hours, 4);
  assert.equal(estimate.lip_sync_hours, 0.25);
  assert.equal(estimate.hours, 6.88);
  const quick = estimateShot(shot, {frames_per_hour: 48, revision_factor: 1, setup_minutes_per_shot: 0});
  assert.equal(quick.hours, 2.25, 'a faster pass with no revision is much cheaper');
});

test('planning fills days without splitting a shot', () => {
  const film = plannedFilm();
  const schedule = newSchedule({title: 'Rooftop', start_date: '2026-12-07', hours_per_day: 6, frames_per_hour: 24, revision_factor: 1, setup_minutes_per_shot: 0});
  const {estimates, days} = planSchedule(film, schedule);

  assert.equal(estimates.length, 3);
  assert.ok(days.length >= 2, 'the film spills over one day');
  const assigned = days.flatMap(day => day.assigned);
  assert.deepEqual(assigned, ['SH1', 'SH2', 'SH3'], 'every shot is planned, in film order');
  for (const day of days) {
    assert.ok(day.hours_planned <= day.capacity_hours, `${day.id} respects its capacity`);
    // A shot never spans two days: its id appears once.
    assert.equal(day.assigned.filter(id => id === day.assigned[0]).length, 1);
  }
  assert.equal(film.shots[0].planned_day, 'D1', 'the plan names the day of each shot');

  // 96+96+48 frames at 24/h with a 0.25h dialogue pass on SH1 = 10.25h, 6h/day -> 2 days.
  assert.equal(days.length, 2);
  assert.equal(days[0].assigned.join(','), 'SH1');
  assert.equal(days.at(-1).assigned.join(','), 'SH2,SH3');

  // A shot longer than a whole day lands whole on its own day and the overload is
  // flagged: a shot is never split across days.
  addShot(film, {id: 'SH4', title: 'Epic', start_frame: 240, duration_frames: 480});
  planSchedule(film, schedule);
  const status = scheduleStatus(schedule, film);
  assert.ok(status.overloaded_days.length >= 1, 'a shot that cannot fit is flagged, never split');
  assert.equal(
    schedule.days.flatMap(day => day.assigned).filter(id => id === 'SH4').length,
    1,
    'the shot lives on exactly one day',
  );
});

test('days and shots move by hand, milestones gate the work', () => {
  const film = plannedFilm();
  const schedule = newSchedule({start_date: '2026-12-07', hours_per_day: 24, frames_per_hour: 24, revision_factor: 1, setup_minutes_per_shot: 0});
  planSchedule(film, schedule);
  const day = assignShot(schedule, film, {shot_id: 'SH3', day_id: 'D1'});
  assert.ok(day.assigned.includes('SH3'));
  assert.ok(!schedule.days.at(-1).assigned.includes('SH3') || schedule.days.length === 1);
  assert.equal(film.shots[2].planned_day, 'D1');
  assert.throws(() => assignShot(schedule, film, {shot_id: 'SH3', day_id: 'D9'}), /No production day/);
  assert.throws(() => assignShot(schedule, film, {shot_id: 'SH9', day_id: 'D1'}), /No shot/);
  assert.throws(() => addDay(schedule, {date: schedule.days[0].date}), /already has a day/);

  const milestone = addMilestone(schedule, {name: 'Animation lock', date: '2026-12-20'});
  assert.equal(milestone.id, 'M1');
  addMilestone(schedule, {name: 'Delivery', date: '2026-12-22', depends_on: 'Animation lock'});
  assert.throws(() => addMilestone(schedule, {date: '2026-12-22'}), /needs a name/);
});

test('the calendar reads like a studio document', () => {
  const film = plannedFilm();
  const schedule = newSchedule({title: 'Rooftop', start_date: '2026-12-07', hours_per_day: 6, frames_per_hour: 24, revision_factor: 1, setup_minutes_per_shot: 0});
  planSchedule(film, schedule);
  addMilestone(schedule, {name: 'Delivery', date: '2026-12-18'});

  const sheet = scheduleSheet(schedule, film);
  assert.match(sheet, /Rooftop - production calendar/);
  assert.match(sheet, /D1  2026-12-07 \(Mon\)/);
  assert.match(sheet, /SH1  Arrival  96f/);
  assert.match(sheet, /Milestones/);
  assert.match(sheet, /2026-12-18  Delivery/);
  assert.match(sheet, /Total planned: \d+(\.\d+)?h across \d+ days/);

  const csv = scheduleCsv(schedule, film);
  const lines = csv.split('\n');
  assert.equal(lines[0], 'day_id,date,weekday,unit,shot_id,title,frames,hours,capacity_hours,day_hours_planned,notes');
  assert.ok(lines.length > 3);
  assert.match(csv, /SH1,Arrival,96,4/);

  const status = scheduleStatus(schedule, film);
  assert.equal(status.shots, 3);
  assert.equal(status.planned, 3);
  assert.deepEqual(status.unplanned, []);
  assert.equal(status.hours_planned, 10.25);
  assert.equal(status.days, 2);
  assert.equal(status.delivery_date, '2026-12-18');
  assert.equal(status.on_track, true);

  // A shot left out of the plan and an overloaded day take the production off track.
  addShot(film, {id: 'SH4', start_frame: 400, duration_frames: 480});
  const behind = scheduleStatus(schedule, film);
  assert.equal(behind.on_track, false);
  assert.deepEqual(behind.unplanned, ['SH4']);
});
