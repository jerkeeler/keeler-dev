import assert from 'node:assert/strict';
import { test } from 'node:test';

import { chartPoint, chartWidth, nearestWeek, trainingSnapshot } from './trainingChart.ts';

const first = {
  day: 7,
  runningMiles: 1.2,
  walkingMiles: 3,
  bicyclingMiles: 0,
  workoutMinutes: 5,
  totalWorkoutMinutes: 65,
};
const second = {
  day: 14,
  runningMiles: 2.4,
  walkingMiles: 3,
  bicyclingMiles: 12.5,
  workoutMinutes: 68,
  totalWorkoutMinutes: 151,
};
const last = {
  day: 15,
  runningMiles: 2.4,
  walkingMiles: 6,
  bicyclingMiles: 25,
  workoutMinutes: 68,
  totalWorkoutMinutes: 302,
};
const history = [first, second, last];

test('nearest week accounts for chart padding and the shorter last week', () => {
  assert.equal(nearestWeek(history, -0.1), 0);
  assert.equal(nearestWeek(history, 0.65), 0);
  assert.equal(nearestWeek(history, 0.73), 1);
  assert.equal(nearestWeek(history, 0.93), 1);
  assert.equal(nearestWeek(history, 0.95), 2);
  assert.equal(nearestWeek(history, 1.1), 2);
  assert.equal(nearestWeek([first], 0.5), 0);
});

test('the same pointer position selects every metric at its plotted point', () => {
  history.forEach((week, index) => {
    const run = chartPoint(week, last, 'runningMiles');
    const walk = chartPoint(week, last, 'walkingMiles');
    const workout = chartPoint(week, last, 'workoutMinutes');
    assert.equal(run.x, walk.x);
    assert.equal(run.x, chartPoint(week, last, 'bicyclingMiles').x);
    assert.equal(run.x, workout.x);
    assert.equal(run.x, chartPoint(week, last, 'totalWorkoutMinutes').x);
    assert.equal(nearestWeek(history, Number(run.x) / chartWidth), index);
  });
  assert.equal(chartPoint(second, last, 'totalWorkoutMinutes').y, '24.50');
  assert.equal(chartPoint(first, last, 'walkingMiles').y, '24.50');
  assert.equal(chartPoint(second, last, 'runningMiles').y, '5.00');
});

test('a metric with no progress stays on the baseline', () => {
  const empty = { ...first, workoutMinutes: 0 };
  assert.deepEqual(chartPoint(empty, empty, 'workoutMinutes'), { x: '146.00', y: '44.00' });
});

test('formats cumulative values and calendar dates independently of local time zones', () => {
  assert.deepEqual(trainingSnapshot(2026, second), {
    date: 'Jan 14',
    runningMiles: '2.4 mi',
    walkingMiles: '3.0 mi',
    bicyclingMiles: '12.5 mi',
    workoutMinutes: '1h 8m',
    totalWorkoutMinutes: '2h 31m',
  });
  assert.equal(trainingSnapshot(2024, { ...last, day: 60 }).date, 'Feb 29');
  assert.equal(trainingSnapshot(2026, { ...last, day: 365 }).date, 'Dec 31');
});
