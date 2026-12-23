import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { getMusic, musicGrid } from './spotify.ts';
import { requestTokens, saveRefreshToken } from './oauth.ts';

const app = { clientId: 'client', clientSecret: 'secret', refreshToken: 'refresh' };

function artist(name: string) {
  return {
    name,
    external_urls: { spotify: `https://open.spotify.com/artist/${name}` },
    images: [640, 320, 160].map((width) => ({ width, url: `https://i.scdn.co/image/${width}` })),
  };
}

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

test('shows four-week top artists first, even when their songs also appear in recent plays', async (t) => {
  const items = [
    play('DDU-DU', 'BLACKPINK', 2),
    play('Misery', 'Paramore', 4),
    play('Pocket', 'Vulfpeck', 3),
    play('older', 'Other', 1),
  ];
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ items }));
  request.mock.mockImplementationOnce(async () => Response.json({ access_token: 'access' }));
  request.mock.mockImplementationOnce(async () => Response.json({ items: [artist('BLACKPINK')] }), 1);
  const music = await getMusic(app);
  assert.deepEqual(
    music.map(({ title }) => title),
    ['BLACKPINK', 'Misery', 'Pocket', 'DDU-DU']
  );
  assert.deepEqual(music[0], {
    title: 'BLACKPINK',
    subtitle: 'Top artist · 4 weeks',
    url: 'https://open.spotify.com/artist/BLACKPINK',
    image: 'https://i.scdn.co/image/320',
  });
  assert.deepEqual(music[3], {
    title: 'DDU-DU',
    subtitle: 'BLACKPINK',
    url: 'https://open.spotify.com/track/DDU-DU',
    image: 'https://i.scdn.co/image/300',
  });
  const refresh = request.mock.calls[0].arguments[1]?.body;
  assert.ok(refresh instanceof URLSearchParams);
  assert.deepEqual(Object.fromEntries(refresh), { grant_type: 'refresh_token', refresh_token: 'refresh' });
  const [, top, recent] = request.mock.calls;
  assert.equal(top.arguments[0], 'https://api.spotify.com/v1/me/top/artists?time_range=short_term&limit=4');
  assert.equal(recent.arguments[0], 'https://api.spotify.com/v1/me/player/recently-played?limit=50');
  for (const call of [top, recent]) assert.deepEqual(call.arguments[1]?.headers, { Authorization: 'Bearer access' });
});

test('keeps Spotify ranking and skips the playback request when four artists qualify', async (t) => {
  const items = ['D', 'B', 'A', 'C'].map(artist);
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ items }));
  request.mock.mockImplementationOnce(async () => Response.json({ access_token: 'access' }));
  assert.deepEqual(
    (await getMusic(app)).map(({ title }) => title),
    ['D', 'B', 'A', 'C']
  );
  assert.equal(request.mock.callCount(), 2);
});

test('keeps eligible artists when recent playback fails', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const items = [
    artist('A'),
    { ...artist('B'), images: [] },
    { ...artist('C'), external_urls: { spotify: 'https://example.org' } },
    artist('D'),
  ];
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 403 }));
  request.mock.mockImplementationOnce(async () => Response.json({ access_token: 'access' }));
  request.mock.mockImplementationOnce(async () => Response.json({ items }), 1);
  const music = await getMusic(app);
  assert.deepEqual(
    music.map(({ title }) => title),
    ['A', 'D']
  );
  assert.equal(musicGrid(music).length, 4);
});

test('uses recent songs when top artists fail and skips replays without excluding repeated artists', async (t) => {
  t.mock.method(console, 'warn', () => {});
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
  request.mock.mockImplementationOnce(async () => new Response(null, { status: 403 }), 1);
  const tracks = await getMusic(app);
  assert.deepEqual(
    tracks.map(({ title }) => title),
    ['a', 'b', 'c', 'd']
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
  request.mock.mockImplementationOnce(async () => Response.json({ items: [] }), 1);
  assert.deepEqual(
    (await getMusic(app)).map(({ title }) => title),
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
  assert.deepEqual(await getMusic({}), []);
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual(await getMusic(app), []);
  request.mock.mockImplementationOnce(async () => Response.json({ access_token: 'access' }));
  assert.deepEqual(await getMusic(app), []);
  assert.equal(warn.mock.callCount(), 3);
});

test('never requests user data in a Netlify deploy preview', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 400 }));
  const { NETLIFY, CONTEXT } = process.env;
  try {
    process.env.NETLIFY = 'true';
    process.env.CONTEXT = 'deploy-preview';
    assert.deepEqual(await getMusic(app), []);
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
  assert.deepEqual(await getMusic(app), []);
  assert.deepEqual(warn.mock.calls[0].arguments, ['Spotify unavailable. Using the fallback tracks.']);
});
