import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { getRecentTracks, musicGrid } from './spotify.ts';
import { requestTokens, saveRefreshToken } from './oauth.ts';

const app = { clientId: 'client', clientSecret: 'secret', refreshToken: 'refresh' };

function play(id: string, artist: string, minute: number) {
  return {
    played_at: new Date(minute * 60_000).toISOString(),
    track: {
      id,
      name: id,
      artists: [
        { id: artist, name: artist },
        { id: 'guest', name: 'Guest' },
      ],
      external_urls: { spotify: `https://open.spotify.com/track/${id}` },
      album: { images: [640, 300, 64].map((width) => ({ width, url: `https://i.scdn.co/image/${width}` })) },
    },
  };
}

test('authorization stores a single refresh token and preserves other settings', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'spotify-test-')), '.env');
  await writeFile(file, 'SITE_URL=example.org');
  saveRefreshToken('spotify', 'first', file);
  saveRefreshToken('strava', 'other', file);
  saveRefreshToken('spotify', 'second', file);
  assert.throws(() => saveRefreshToken('strava', 'invalid\nOTHER=value', file));
  assert.equal(
    await readFile(file, 'utf8'),
    'SITE_URL=example.org\nSPOTIFY_REFRESH_TOKEN=second\n\nSTRAVA_REFRESH_TOKEN=other\n'
  );
});

test('exchanges a local code with client authentication', async (t) => {
  const tokens = { access_token: 'access', refresh_token: 'refresh' };
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json(tokens));
  const grant = { grant_type: 'authorization_code', code: 'code', redirect_uri: 'http://127.0.0.1:8888/callback' };
  assert.deepEqual(await requestTokens('spotify', app, grant), tokens);
  const [url, options] = request.mock.calls[0].arguments;
  assert.equal(url, 'https://accounts.spotify.com/api/token');
  assert.equal(options?.method, 'POST');
  assert.equal(options?.redirect, 'error');
  assert.equal(
    new Headers(options?.headers).get('Authorization'),
    'Basic ' + Buffer.from('client:secret').toString('base64')
  );
  assert.ok(options?.body instanceof URLSearchParams);
  assert.deepEqual(Object.fromEntries(options.body), grant);
});

test('requests recent plays and keeps the latest song from each of four lead artists', async (t) => {
  const items = [
    play('old', 'A', 2),
    play('b', 'B', 4),
    play('a', 'A', 6),
    play('other', 'A', 5),
    play('c', 'C', 3),
    play('d', 'D', 1),
    play('e', 'E', 0),
  ];
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ items }));
  request.mock.mockImplementationOnce(async () => Response.json({ access_token: 'access' }));
  const tracks = await getRecentTracks(app);
  assert.deepEqual(
    tracks.map(({ title }) => title),
    ['a', 'b', 'c', 'd']
  );
  assert.deepEqual(tracks[0], {
    title: 'a',
    subtitle: 'A',
    url: 'https://open.spotify.com/track/a',
    image: 'https://i.scdn.co/image/300',
  });
  const refresh = request.mock.calls[0].arguments[1]?.body;
  assert.ok(refresh instanceof URLSearchParams);
  assert.deepEqual(Object.fromEntries(refresh), { grant_type: 'refresh_token', refresh_token: 'refresh' });
  const [url, options] = request.mock.calls[1].arguments;
  assert.equal(url, 'https://api.spotify.com/v1/me/player/recently-played?limit=50');
  assert.deepEqual(options?.headers, { Authorization: 'Bearer access' });
});

test('fills with the newest other songs, skips replays and preserves chronology', async (t) => {
  const items = [
    play('a', 'A', 6),
    play('a', 'A', 5),
    play('b', 'A', 4),
    play('c', 'A', 3),
    play('d', 'A', 2),
    play('e', 'B', 1),
  ];
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ items }));
  request.mock.mockImplementationOnce(async () => Response.json({ access_token: 'access' }));
  const tracks = await getRecentTracks(app);
  assert.deepEqual(
    tracks.map(({ title }) => title),
    ['a', 'b', 'c', 'e']
  );
});

test('ignores unavailable plays and untrusted links or artwork before selecting songs', async (t) => {
  const badLink = play('bad', 'A', 4);
  badLink.track.external_urls.spotify = 'https://example.org/track/bad';
  const badImage = play('unsafe', 'A', 3);
  badImage.track.album.images = [{ width: 300, url: 'https://example.org/image' }];
  const items = [{ track: null }, badLink, badImage, play('ok', 'A', 1)];
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ items }));
  request.mock.mockImplementationOnce(async () => Response.json({ access_token: 'access' }));
  assert.deepEqual(
    (await getRecentTracks(app)).map(({ title }) => title),
    ['ok']
  );
});

test('fills short or empty histories without repeating a fallback song', () => {
  const fallback = musicGrid([]);
  assert.equal(fallback.length, 4);
  const tracks = musicGrid([fallback[2]]);
  assert.equal(tracks[0], fallback[2]);
  assert.equal(tracks.length, 4);
  assert.equal(new Set(tracks.map(({ url }) => url)).size, 4);
});

test('uses the fallback tracks for unconfigured, expired and unavailable accounts', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 400 }));
  assert.deepEqual(await getRecentTracks({}), []);
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual(await getRecentTracks(app), []);
  request.mock.mockImplementationOnce(async () => Response.json({ access_token: 'access' }));
  assert.deepEqual(await getRecentTracks(app), []);
  assert.equal(warn.mock.callCount(), 2);
});

test('never requests user data in a Netlify deploy preview', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 400 }));
  const { NETLIFY, CONTEXT } = process.env;
  try {
    process.env.NETLIFY = 'true';
    process.env.CONTEXT = 'deploy-preview';
    assert.deepEqual(await getRecentTracks(app), []);
    assert.equal(request.mock.callCount(), 0);
  } finally {
    if (NETLIFY === undefined) delete process.env.NETLIFY;
    else process.env.NETLIFY = NETLIFY;
    if (CONTEXT === undefined) delete process.env.CONTEXT;
    else process.env.CONTEXT = CONTEXT;
  }
});

test('keeps sensitive provider exceptions out of Spotify build warnings', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Sensitive token error');
  });
  assert.deepEqual(await getRecentTracks(app), []);
  assert.deepEqual(warn.mock.calls[0].arguments, ['Spotify unavailable. Using the fallback tracks.']);
});
