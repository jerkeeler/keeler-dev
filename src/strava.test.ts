import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getTraining } from './strava.ts';

const credentials = { clientId: 'client', clientSecret: 'secret', refreshToken: 'refresh' };
const run = { sport_type: 'Run', start_date_local: '2026-01-01T00:00:00Z', distance: 1609.344, elapsed_time: 600 };
const now = new Date('2027-01-01T02:00:00Z'); // Still December in New York.

test('keeps workout and strength time separate from total elapsed time across pages', async (t) => {
  const responses = [
    Response.json({ access_token: 'access' }),
    Response.json([
      { ...run, sport_type: 'TrailRun' },
      { ...run, sport_type: 'VirtualRun' },
      { ...run, sport_type: 'Walk', distance: 804.672 },
      { ...run, sport_type: 'Hike' },
      { ...run, sport_type: 'Workout', distance: 0, moving_time: 1200, elapsed_time: 2990 },
      { ...run, sport_type: 'WeightTraining', distance: 0, elapsed_time: 1210 },
    ]),
    Response.json([run, { ...run, start_date_local: '2025-12-31T23:59:59Z' }]),
    Response.json([]),
  ];
  const request = t.mock.method(globalThis, 'fetch', async () => responses.shift());

  const result = await getTraining(credentials, now);
  assert.ok(result);
  const { history, ...totals } = result;
  assert.equal(history.length, 53);
  assert.deepEqual(history.at(-1), {
    day: 365,
    runningMiles: 3,
    walkingMiles: 0.5,
    bicyclingMiles: 0,
    workoutMinutes: 70,
    totalWorkoutMinutes: 120,
  });
  assert.deepEqual(totals, {
    year: '2026',
    runningMiles: '3.0',
    walkingMiles: '0.5',
    bicyclingMiles: '0.0',
    workoutTime: '1h 10m',
    totalWorkoutTime: '2h 0m',
  });
  const [endpoint, options] = request.mock.calls[0].arguments;
  assert.equal(endpoint, 'https://www.strava.com/oauth/token');
  assert.ok(options?.body instanceof URLSearchParams);
  assert.deepEqual(Object.fromEntries(options.body), {
    client_id: 'client',
    client_secret: 'secret',
    grant_type: 'refresh_token',
    refresh_token: 'refresh',
  });
  const pages = request.mock.calls.slice(1).map(({ arguments: [url] }) => new URL(String(url)));
  assert.deepEqual(
    pages.map((url) => url.searchParams.get('page')),
    ['1', '2', '3']
  );
  assert.equal(pages[0].pathname, '/api/v3/athlete/activities');
  assert.equal(pages[0].searchParams.get('per_page'), '200');
  assert.equal(pages[0].searchParams.get('after'), String(Date.UTC(2025, 11, 31) / 1000));
  assert.equal(pages[0].searchParams.get('before'), String(now.getTime() / 1000 + 1));
  assert.deepEqual(request.mock.calls[1].arguments[1]?.headers, { Authorization: 'Bearer access' });
});

test('sums seconds before rounding both cumulative times, including sports without a distance chart', async (t) => {
  const responses = [
    Response.json({ access_token: 'access' }),
    Response.json([
      { ...run, sport_type: 'Workout', elapsed_time: 25 },
      { ...run, sport_type: 'WeightTraining', elapsed_time: 25 },
      { ...run, sport_type: 'Sail', elapsed_time: 40 },
    ]),
    Response.json([]),
  ];
  t.mock.method(globalThis, 'fetch', async () => responses.shift());
  const training = await getTraining(credentials, now);
  assert.equal(training?.workoutTime, '0h 1m');
  assert.equal(training?.totalWorkoutTime, '0h 2m');
});

test('shows zero totals for a new year with no activities', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json([]));
  request.mock.mockImplementationOnce(async () => Response.json({ access_token: 'access' }));
  assert.deepEqual(await getTraining(credentials, new Date('2027-01-01T05:00:00Z')), {
    year: '2027',
    runningMiles: '0.0',
    walkingMiles: '0.0',
    bicyclingMiles: '0.0',
    workoutTime: '0h 0m',
    totalWorkoutTime: '0h 0m',
    history: [
      { day: 1, runningMiles: 0, walkingMiles: 0, bicyclingMiles: 0, workoutMinutes: 0, totalWorkoutMinutes: 0 },
    ],
  });
});

test('includes private and followers-only walks without returning individual activity data', async (t) => {
  const walk = { ...run, sport_type: 'Walk' };
  const responses = [
    Response.json({ access_token: 'access' }),
    Response.json([
      { ...walk, visibility: 'only_me', private: true, name: 'Private walk', map: { summary_polyline: 'route' } },
      { ...walk, visibility: 'followers_only' },
      { ...walk, visibility: 'everyone' },
    ]),
    Response.json([]),
  ];
  t.mock.method(globalThis, 'fetch', async () => responses.shift());
  assert.deepEqual(await getTraining(credentials, new Date('2026-01-02T12:00:00Z')), {
    year: '2026',
    runningMiles: '0.0',
    walkingMiles: '3.0',
    bicyclingMiles: '0.0',
    workoutTime: '0h 0m',
    totalWorkoutTime: '0h 30m',
    history: [
      { day: 2, runningMiles: 0, walkingMiles: 3, bicyclingMiles: 0, workoutMinutes: 0, totalWorkoutMinutes: 30 },
    ],
  });
});

test('weekly series carry empty weeks forward and include the partial week in calendar order', async (t) => {
  const responses = [
    Response.json({ access_token: 'access' }),
    Response.json([
      { ...run, sport_type: 'Walk', start_date_local: '2026-01-23T12:00:00Z' },
      { ...run, sport_type: 'WeightTraining', start_date_local: '2026-01-22T09:30:00Z' },
      { ...run, sport_type: 'Workout', start_date_local: '2026-01-08T08:30:00Z' },
      { ...run, sport_type: 'Ride', start_date_local: '2026-01-08T00:00:00Z' },
    ]),
    Response.json([{ ...run, start_date_local: '2026-01-07T23:59:59Z' }, run]),
    Response.json([]),
  ];
  t.mock.method(globalThis, 'fetch', async () => responses.shift());
  const training = await getTraining(credentials, new Date('2026-01-24T01:00:00Z'));
  assert.deepEqual(training?.history, [
    { day: 7, runningMiles: 2, walkingMiles: 0, bicyclingMiles: 0, workoutMinutes: 0, totalWorkoutMinutes: 20 },
    { day: 14, runningMiles: 2, walkingMiles: 0, bicyclingMiles: 1, workoutMinutes: 10, totalWorkoutMinutes: 40 },
    { day: 21, runningMiles: 2, walkingMiles: 0, bicyclingMiles: 1, workoutMinutes: 10, totalWorkoutMinutes: 40 },
    { day: 23, runningMiles: 2, walkingMiles: 1, bicyclingMiles: 1, workoutMinutes: 20, totalWorkoutMinutes: 60 },
  ]);
});

test('sums all cycling types before rounding and keeps other sports separate', async (t) => {
  const responses = [
    Response.json({ access_token: 'access' }),
    Response.json(
      [
        'Ride',
        'GravelRide',
        'MountainBikeRide',
        'VirtualRide',
        'EBikeRide',
        'EMountainBikeRide',
        'Handcycle',
        'Velomobile',
      ].map((sport_type) => ({ ...run, sport_type, distance: 750, private: true }))
    ),
    Response.json([
      { ...run, sport_type: 'Ride', start_date_local: '2025-12-31T23:59:59Z' },
      { ...run, sport_type: 'Sail' },
      { ...run, sport_type: 'VirtualRow' },
      { ...run, sport_type: 'Wheelchair' },
    ]),
    Response.json([]),
  ];
  t.mock.method(globalThis, 'fetch', async () => responses.shift());
  const training = await getTraining(credentials, new Date('2026-01-02T12:00:00Z'));
  assert.equal(training?.bicyclingMiles, '3.7');
  assert.deepEqual(training?.history, [
    { day: 2, runningMiles: 0, walkingMiles: 0, bicyclingMiles: 3.7, workoutMinutes: 0, totalWorkoutMinutes: 110 },
  ]);
});

test('includes trainer rides and treadmill runs alongside outdoor and virtual distances exactly once', async (t) => {
  const responses = [
    Response.json({ access_token: 'access' }),
    Response.json([
      { ...run, trainer: true },
      { ...run, sport_type: 'Ride', trainer: true },
      { ...run, sport_type: 'VirtualRun', trainer: true },
      { ...run, sport_type: 'VirtualRide', trainer: true },
      { ...run, sport_type: 'VirtualRow', trainer: true },
      { ...run, sport_type: 'Ride', trainer: false },
      { ...run, sport_type: 'TrailRun' },
      run,
    ]),
    Response.json([]),
  ];
  t.mock.method(globalThis, 'fetch', async () => responses.shift());
  const training = await getTraining(credentials, new Date('2026-01-02T12:00:00Z'));
  assert.deepEqual(training?.history, [
    { day: 2, runningMiles: 4, walkingMiles: 0, bicyclingMiles: 3, workoutMinutes: 0, totalWorkoutMinutes: 80 },
  ]);
});

test('omits the section rather than showing incomplete totals on a failed page', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 429 }));
  request.mock.mockImplementationOnce(async () => Response.json({ access_token: 'access' }));
  request.mock.mockImplementationOnce(async () => Response.json([run]), 1);
  assert.equal(await getTraining(credentials, now), undefined);
  assert.equal(request.mock.callCount(), 3);
});

test('skips Strava when unconfigured', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json([]));
  assert.equal(await getTraining({}), undefined);
  assert.equal(request.mock.callCount(), 0);
});
