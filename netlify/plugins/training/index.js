import { getStore } from '@netlify/blobs';

export async function onPreBuild({ netlifyConfig }) {
  if (process.env.CONTEXT !== 'production') return;
  try {
    const store = getStore({ name: 'strava', consistency: 'strong' });
    const totals = await store.get('totals', { type: 'json' });
    const year = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric' }).format(new Date());
    if (totals?.year !== year) return;
    const { runningMiles, walkingMiles, movingTime } = totals;
    netlifyConfig.build.environment.NOW_TRAINING = JSON.stringify({ year, runningMiles, walkingMiles, movingTime });
  } catch {
    console.warn('Could not load training totals. Continuing without them.');
  }
}
