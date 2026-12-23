import { getStore } from '@netlify/blobs';

export async function onPreBuild({ netlifyConfig }) {
  if (process.env.CONTEXT !== 'production') return;
  try {
    const store = getStore({ name: 'strava', consistency: 'strong' });
    const totals = await store.get('totals', { type: 'json' });
    const year = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric' }).format(new Date());
    if (totals?.year !== year || !totals.history?.length || !totals.workoutTime) return;
    const { runningMiles, walkingMiles, bicyclingMiles, workoutTime, totalWorkoutTime } = totals;
    const history = totals.history.map(
      ({ day, runningMiles, walkingMiles, bicyclingMiles, workoutMinutes, totalWorkoutMinutes }) => ({
        day,
        runningMiles,
        walkingMiles,
        bicyclingMiles,
        workoutMinutes,
        totalWorkoutMinutes,
      })
    );
    netlifyConfig.build.environment.NOW_TRAINING = JSON.stringify({
      year,
      runningMiles,
      walkingMiles,
      bicyclingMiles,
      workoutTime,
      totalWorkoutTime,
      history,
    });
  } catch {
    console.warn('Could not load training totals. Continuing without them.');
  }
}
