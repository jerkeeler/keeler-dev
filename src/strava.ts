import { refreshAccessToken, type Credentials } from './oauth.ts';

type Activity = {
  sport_type: string;
  start_date_local: string;
  moving_time: number;
  distance: number;
};

const runs = new Set(['Run', 'TrailRun', 'VirtualRun']);
const metersPerMile = 1609.344;

export async function getTraining(credentials: Credentials, now = new Date()) {
  // The Strava connection is for the athlete's local preview only.
  if (process.env.NETLIFY) return;

  try {
    const token = await refreshAccessToken('strava', credentials);
    if (!token) return;

    const year = new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: 'America/New_York' }).format(now);
    const url = new URL('https://www.strava.com/api/v3/athlete/activities');
    // Include the UTC boundary day, then use the local date of each activity.
    url.searchParams.set('after', String(Date.UTC(Number(year) - 1, 11, 31) / 1000));
    url.searchParams.set('before', String(Math.floor(now.getTime() / 1000) + 1));
    url.searchParams.set('per_page', '200');
    const signal = AbortSignal.timeout(15000);
    let running = 0;
    let walking = 0;
    let seconds = 0;

    // Strava can return a short page before the end of the list.
    for (let page = 1; ; page++) {
      url.searchParams.set('page', String(page));
      const response = await fetch(url.href, { headers: { Authorization: `Bearer ${token}` }, signal });
      if (!response.ok) throw new Error(`Strava returned ${response.status}`);
      const activities: Activity[] = await response.json();
      if (!Array.isArray(activities)) throw new Error('Invalid activity list');
      if (!activities.length) break;
      for (const activity of activities) {
        if (!activity.start_date_local.startsWith(`${year}-`)) continue;
        if (runs.has(activity.sport_type)) running += activity.distance;
        if (activity.sport_type === 'Walk') walking += activity.distance;
        seconds += activity.moving_time;
      }
    }

    if (![running, walking, seconds].every(Number.isFinite)) throw new Error('Invalid activity totals');
    const minutes = Math.round(seconds / 60);
    return {
      year,
      runningMiles: (running / metersPerMile).toFixed(1),
      walkingMiles: (walking / metersPerMile).toFixed(1),
      movingTime: `${Math.floor(minutes / 60)}h ${minutes % 60}m`,
    };
  } catch {
    console.warn('Strava unavailable. Omitting training totals.');
    return;
  }
}
