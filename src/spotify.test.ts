import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { getTopArtists } from './spotify.ts';
import { requestTokens, saveRefreshToken } from './oauth.ts';

const app = { clientId: 'client', clientSecret: 'secret', refreshToken: 'refresh' };
const artist = {
  name: 'Example',
  external_urls: { spotify: 'https://open.spotify.com/artist/example' },
  images: [640, 320, 160].map((width) => ({ width, url: `https://i.scdn.co/image/${width}` })),
};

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

test('requests four short-term artists and shows only the available results', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [artist] }));
  request.mock.mockImplementationOnce(async () => Response.json({ access_token: 'access' }));
  assert.deepEqual(await getTopArtists(app), [
    { name: 'Example', url: artist.external_urls.spotify, image: 'https://i.scdn.co/image/320' },
  ]);
  const refresh = request.mock.calls[0].arguments[1]?.body;
  assert.ok(refresh instanceof URLSearchParams);
  assert.deepEqual(Object.fromEntries(refresh), { grant_type: 'refresh_token', refresh_token: 'refresh' });
  const [url, options] = request.mock.calls[1].arguments;
  assert.equal(url, 'https://api.spotify.com/v1/me/top/artists?time_range=short_term&limit=4');
  assert.deepEqual(options?.headers, { Authorization: 'Bearer access' });
});

test('keeps the first four artists in Spotify order when the response exceeds the limit', async (t) => {
  const items = ['A', 'B', 'C', 'D', 'E'].map((name) => ({ ...artist, name }));
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ items }));
  request.mock.mockImplementationOnce(async () => Response.json({ access_token: 'access' }));

  const artists = await getTopArtists(app);
  assert.deepEqual(
    artists.map(({ name }) => name),
    ['A', 'B', 'C', 'D']
  );
});

test('keeps the artist link without a photo and drops untrusted destinations', async (t) => {
  const items = [
    { ...artist, images: [] },
    { ...artist, external_urls: { spotify: 'https://example.org' } },
  ];
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ items }));
  request.mock.mockImplementationOnce(async () => Response.json({ access_token: 'access' }));
  assert.deepEqual(await getTopArtists(app), [
    { name: 'Example', url: artist.external_urls.spotify, image: undefined },
  ]);
});

test('uses the manual links for unconfigured, expired and unavailable accounts', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 400 }));
  assert.deepEqual(await getTopArtists({}), []);
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual(await getTopArtists(app), []);
  request.mock.mockImplementationOnce(async () => Response.json({ access_token: 'access' }));
  assert.deepEqual(await getTopArtists(app), []);
  assert.equal(warn.mock.callCount(), 2);
});

test('never requests user data in a Netlify deploy preview', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 400 }));
  const { NETLIFY, CONTEXT } = process.env;
  try {
    process.env.NETLIFY = 'true';
    process.env.CONTEXT = 'deploy-preview';
    assert.deepEqual(await getTopArtists(app), []);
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
  assert.deepEqual(await getTopArtists(app), []);
  assert.deepEqual(warn.mock.calls[0].arguments, ['Spotify unavailable. Using the manual Music links.']);
});
