import { refreshAccessToken, type Credentials } from './oauth.ts';
import { formatWorkoutTime } from './utils.ts';

type Activity = {
  sport_type: string;
  start_date_local: string;
  elapsed_time: number;
  distance: number;
};

// Strava flags trainer rides and treadmill runs separately from their sport type.
const runs = new Set(['Run', 'TrailRun', 'VirtualRun']);
const rides = new Set([
  'Ride',
  'GravelRide',
  'MountainBikeRide',
  'VirtualRide',
  'EBikeRide',
  'EMountainBikeRide',
  'Handcycle',
  'Velomobile',
]);
const workouts = new Set(['Workout', 'WeightTraining']);
const metersPerMile = 1609.344;
const dayMs = 86_400_000;
const easternDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

type Week = { running: number; walking: number; bicycling: number; workoutSeconds: number; totalSeconds: number };

function addActivities(weeks: Week[], activities: Activity[], yearStart: number) {
  const year = new Date(yearStart).getUTCFullYear();
  for (const activity of activities) {
    if (!activity.start_date_local.startsWith(`${year}-`)) continue;
    // Use local calendar dates as UTC midnights so daylight saving never shifts a week.
    const date = Date.parse(activity.start_date_local.slice(0, 10));
    const index = Math.floor((date - yearStart) / (7 * dayMs));
    const week = weeks[Math.min(index, weeks.length - 1)];
    if (runs.has(activity.sport_type)) week.running += activity.distance;
    if (activity.sport_type === 'Walk') week.walking += activity.distance;
    if (rides.has(activity.sport_type)) week.bicycling += activity.distance;
    if (workouts.has(activity.sport_type)) week.workoutSeconds += activity.elapsed_time;
    week.totalSeconds += activity.elapsed_time;
  }
}

function cumulativeTraining(year: string, days: number, weeks: Week[]) {
  let running = 0;
  let walking = 0;
  let bicycling = 0;
  let workoutSeconds = 0;
  let totalSeconds = 0;
  const history = weeks.map((week, index) => {
    running += week.running;
    walking += week.walking;
    bicycling += week.bicycling;
    workoutSeconds += week.workoutSeconds;
    totalSeconds += week.totalSeconds;
    return {
      day: Math.min((index + 1) * 7, days),
      runningMiles: Number((running / metersPerMile).toFixed(1)),
      walkingMiles: Number((walking / metersPerMile).toFixed(1)),
      bicyclingMiles: Number((bicycling / metersPerMile).toFixed(1)),
      workoutMinutes: Math.round(workoutSeconds / 60),
      totalWorkoutMinutes: Math.round(totalSeconds / 60),
    };
  });

  if (![running, walking, bicycling, workoutSeconds, totalSeconds].every(Number.isFinite)) {
    throw new Error('Invalid activity totals');
  }
  const last = history[history.length - 1];
  return {
    year,
    runningMiles: last.runningMiles.toFixed(1),
    walkingMiles: last.walkingMiles.toFixed(1),
    bicyclingMiles: last.bicyclingMiles.toFixed(1),
    workoutTime: formatWorkoutTime(last.workoutMinutes),
    totalWorkoutTime: formatWorkoutTime(last.totalWorkoutMinutes),
    history,
  };
}

export async function getTraining(credentials: Credentials, now = new Date()) {
  try {
    const token = await refreshAccessToken('strava', credentials);
    if (!token) return;

    const today = easternDate.format(now);
    const year = today.slice(0, 4);
    const yearStart = Date.parse(`${year}-01-01`);
    const days = (Date.parse(today) - yearStart) / dayMs + 1;
    const weeks = Array.from({ length: Math.ceil(days / 7) }, () => ({
      running: 0,
      walking: 0,
      bicycling: 0,
      workoutSeconds: 0,
      totalSeconds: 0,
    }));
    const url = new URL('https://www.strava.com/api/v3/athlete/activities');
    // Include the UTC boundary day, then use the local date of each activity.
    url.searchParams.set('after', String((yearStart - dayMs) / 1000));
    url.searchParams.set('before', String(Math.floor(now.getTime() / 1000) + 1));
    url.searchParams.set('per_page', '200');
    const signal = AbortSignal.timeout(15000);

    // Strava can return a short page before the end of the list.
    for (let page = 1; ; page++) {
      url.searchParams.set('page', String(page));
      const response = await fetch(url.href, {
        headers: { Authorization: `Bearer ${token}` },
        redirect: 'error',
        signal,
      });
      if (!response.ok) throw new Error(`Strava returned ${response.status}`);
      const activities: Activity[] = await response.json();
      if (!Array.isArray(activities)) throw new Error('Invalid activity list');
      if (!activities.length) break;
      addActivities(weeks, activities, yearStart);
    }

    return cumulativeTraining(year, days, weeks);
  } catch {
    console.warn('Strava unavailable. Omitting training totals.');
    return;
  }
}

export type Training = NonNullable<Awaited<ReturnType<typeof getTraining>>>;
