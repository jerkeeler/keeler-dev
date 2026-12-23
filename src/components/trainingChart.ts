import type { Training } from '../strava';
import { formatWorkoutTime } from '../utils.ts';

export type Week = Training['history'][number];
export type Metric = Exclude<keyof Week, 'day'>;

const left = 3;
const right = 146;
export const chartWidth = 150;

export function chartPoint(week: Week, last: Week, metric: Metric) {
  const x = left + (week.day / last.day) * (right - left);
  const y = last[metric] ? 44 - (week[metric] / last[metric]) * 39 : 44;
  return { x: x.toFixed(2), y: y.toFixed(2) };
}

export function nearestWeek(history: Week[], fraction: number) {
  const last = history[history.length - 1];
  const day = ((fraction * chartWidth - left) / (right - left)) * last.day;
  // The final week may be shorter than the others.
  return history.reduce(
    (nearest, week, index) => (Math.abs(week.day - day) < Math.abs(history[nearest].day - day) ? index : nearest),
    0
  );
}

const monthDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function trainingSnapshot(year: number, week: Week) {
  return {
    date: monthDay.format(Date.UTC(year, 0, week.day)),
    runningMiles: `${week.runningMiles.toFixed(1)} mi`,
    walkingMiles: `${week.walkingMiles.toFixed(1)} mi`,
    // Older Netlify snapshots may be missing newer metrics until the next refresh.
    bicyclingMiles: Number.isFinite(week.bicyclingMiles) ? `${week.bicyclingMiles.toFixed(1)} mi` : '',
    workoutMinutes: formatWorkoutTime(week.workoutMinutes),
    totalWorkoutMinutes: Number.isFinite(week.totalWorkoutMinutes) ? formatWorkoutTime(week.totalWorkoutMinutes) : '',
  };
}
