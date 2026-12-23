import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { getStore, setEnvironmentContext } from '@netlify/blobs';

import scheduleDeploy, { config } from './functions/schedule-deploy.ts';
import { onPreBuild } from './plugins/training/index.js';

const hook = 'https://example.org/build';
const year = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric' }).format(new Date());
const totals = {
  year,
  runningMiles: '1.0',
  walkingMiles: '0.0',
  bicyclingMiles: '2.0',
  workoutTime: '0h 10m',
  totalWorkoutTime: '0h 30m',
};

function setup(t: TestContext) {
  const env = new Map([
    ['BUILD_HOOK', hook],
    ['STRAVA_CLIENT_ID', 'test-id'],
    ['STRAVA_CLIENT_SECRET', 'test-secret'],
    ['STRAVA_REFRESH_TOKEN', 'initial'],
  ]);
  globalThis.Netlify = { env } as unknown as typeof Netlify;
  setEnvironmentContext({ siteID: 'test', token: 'test' });
  const store = Object.getPrototypeOf(getStore('strava'));
  const blobs = new Map<string, unknown>();
  t.mock.method(store, 'get', async (key: string) => blobs.get(key) ?? null);
  t.mock.method(store, 'setJSON', async (key: string, value: unknown) => blobs.set(key, value));
  t.mock.method(store, 'set', async (key: string, value: Blob) => blobs.set(key, await value.arrayBuffer()));
  const request = t.mock.method(globalThis, 'fetch', async (input: string) => {
    if (input === hook) return new Response(null, { status: 200 });
    if (input === 'https://www.strava.com/oauth/token')
      return Response.json({ access_token: 'access', refresh_token: 'replacement' });
    if (new URL(input).searchParams.get('page') === '1') {
      return Response.json([
        { sport_type: 'Workout', start_date_local: `${year}-01-01`, elapsed_time: 600, distance: 0 },
        { sport_type: 'GravelRide', start_date_local: `${year}-01-01`, elapsed_time: 600, distance: 3218.688 },
        { sport_type: 'Run', start_date_local: `${year}-01-01`, elapsed_time: 600, distance: 1609.344 },
      ]);
    }
    return Response.json([]);
  });
  const original = process.env.CONTEXT;
  process.env.CONTEXT = 'production';
  t.after(() => {
    if (original === undefined) delete process.env.CONTEXT;
    else process.env.CONTEXT = original;
  });
  return { env, blobs, request };
}

test('weekly job saves only totals before rebuilding and uses the rotated token on the next run', async (t) => {
  const { request, blobs, env } = setup(t);
  assert.equal(config.schedule, '@weekly');
  assert.equal((await scheduleDeploy()).status, 200);
  const { history, ...saved } = blobs.get('totals') as import('../src/strava.ts').Training;
  assert.deepEqual(saved, totals);
  assert.ok(history.length > 0);
  assert.deepEqual(history[0], {
    day: Math.min(7, history.at(-1)!.day),
    runningMiles: 1,
    walkingMiles: 0,
    bicyclingMiles: 2,
    workoutMinutes: 10,
    totalWorkoutMinutes: 30,
  });
  assert.equal(request.mock.calls[3].arguments[0], hook);
  assert.equal(request.mock.calls[3].arguments[1]?.method, 'POST');
  const token = blobs.get('token');
  assert.ok(token instanceof ArrayBuffer);
  assert.ok(!Buffer.from(token).includes('replacement'));

  await scheduleDeploy();
  const nextGrant = request.mock.calls[4].arguments[1]?.body;
  assert.ok(nextGrant instanceof URLSearchParams);
  assert.equal(nextGrant.get('refresh_token'), 'replacement');

  t.mock.method(console, 'warn', () => {});
  env.set('STRAVA_REFRESH_TOKEN', 'reauthorized');
  await scheduleDeploy();
  const newGrant = request.mock.calls[8].arguments[1]?.body;
  assert.ok(newGrant instanceof URLSearchParams);
  assert.equal(newGrant.get('refresh_token'), 'reauthorized');
});

test('a Strava failure preserves the previous totals and still triggers the build', async (t) => {
  const { request, blobs } = setup(t);
  t.mock.method(console, 'warn', () => {});
  blobs.set('totals', totals);
  request.mock.mockImplementationOnce(async () => new Response(null, { status: 401 }));
  assert.equal((await scheduleDeploy()).status, 200);
  assert.equal(request.mock.calls[1].arguments[0], hook);
  assert.deepEqual(blobs.get('totals'), totals);
});

test('a missing Strava configuration leaves the weekly hook intact and reports hook errors', async (t) => {
  const { request, env } = setup(t);
  t.mock.method(console, 'error', () => {});
  env.delete('STRAVA_CLIENT_SECRET');
  request.mock.mockImplementationOnce(async () => new Response(null, { status: 500 }));
  assert.equal((await scheduleDeploy()).status, 502);
  assert.equal(request.mock.calls[0].arguments[0], hook);
  assert.equal(request.mock.calls[0].arguments[1]?.method, 'POST');
  env.delete('BUILD_HOOK');
  assert.equal((await scheduleDeploy()).status, 500);
  assert.equal(request.mock.callCount(), 1);
});

test('keeps tokens and build hook URLs out of logs and responses on network errors', async (t) => {
  const { request } = setup(t);
  const warn = t.mock.method(console, 'warn', () => {});
  const error = t.mock.method(console, 'error', () => {});
  request.mock.mockImplementation(async () => {
    throw new Error(`Sensitive token error at ${hook}`);
  });
  const response = await scheduleDeploy();
  assert.equal(response.status, 502);
  assert.equal(await response.text(), '');
  assert.deepEqual(
    warn.mock.calls.map((call) => call.arguments),
    [['Strava unavailable. Omitting training totals.']]
  );
  assert.deepEqual(
    error.mock.calls.map((call) => call.arguments),
    [['Could not reach the build hook.']]
  );
});

test('keeps the existing three metrics until the first refresh with cycling data', async (t) => {
  const { blobs } = setup(t);
  const previous = {
    year,
    runningMiles: '1.0',
    walkingMiles: '0.0',
    workoutTime: '0h 10m',
    history: [{ day: 7, runningMiles: 1, walkingMiles: 0, workoutMinutes: 10 }],
  };
  blobs.set('totals', previous);
  const environment: Record<string, string> = {};
  await onPreBuild({ netlifyConfig: { build: { environment } } });
  assert.deepEqual(JSON.parse(environment.NOW_TRAINING), previous);
});

test('only production builds receive current-year training fields', async (t) => {
  const { blobs } = setup(t);
  const environment: Record<string, string> = {};
  const args = { netlifyConfig: { build: { environment } } };
  await onPreBuild(args);
  assert.deepEqual(environment, {});
  blobs.set('totals', { ...totals, year: '2000' });
  await onPreBuild(args);
  assert.deepEqual(environment, {});
  const week = {
    day: 7,
    runningMiles: 1,
    walkingMiles: 0,
    bicyclingMiles: 2,
    workoutMinutes: 10,
    totalWorkoutMinutes: 30,
  };
  blobs.set('totals', { ...totals, extra: 'ignored', history: [{ ...week, extra: 'ignored' }] });
  process.env.CONTEXT = 'deploy-preview';
  await onPreBuild(args);
  assert.deepEqual(environment, {});
  process.env.CONTEXT = 'production';
  await onPreBuild(args);
  assert.deepEqual(JSON.parse(environment.NOW_TRAINING), { ...totals, history: [week] });
});
