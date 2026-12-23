import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { requestTokens, saveRefreshToken } from '../src/spotify.ts';

const clientId = process.env.SPOTIFY_CLIENT_ID;
const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
if (!clientId || !clientSecret) {
  console.error('Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in .env first.');
  process.exit(1);
}

const redirect = 'http://127.0.0.1:8888/callback';
const state = randomBytes(32).toString('hex');
const authorize = new URL('https://accounts.spotify.com/authorize');
authorize.search = new URLSearchParams({
  client_id: clientId,
  response_type: 'code',
  redirect_uri: redirect,
  scope: 'user-top-read',
  state,
}).toString();

const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Referrer-Policy', 'no-referrer');
  const { pathname, searchParams } = new URL(request.url ?? '/', redirect);
  if (request.method !== 'GET' || pathname !== '/callback' || searchParams.get('state') !== state) {
    response.writeHead(400).end('Invalid sign-in request.');
    return;
  }

  server.close();
  clearTimeout(timeout);
  try {
    const code = searchParams.get('code');
    if (!code) throw new Error('Authorization cancelled');
    const tokens = await requestTokens(
      { clientId, clientSecret },
      {
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirect,
      }
    );
    if (!tokens.refresh_token) throw new Error('Missing refresh token');
    await saveRefreshToken(tokens.refresh_token);
    response.end('Spotify connected. You can close this tab.');
    console.log('Saved SPOTIFY_REFRESH_TOKEN in .env.');
  } catch {
    response.writeHead(400).end('Could not connect Spotify. Check your app settings and try again.');
    console.error('Spotify authorization failed. Check the redirect URI and credentials.');
    process.exitCode = 1;
  }
});

const timeout = setTimeout(() => {
  server.close();
  console.error('Sign-in timed out. Run npm run spotify:auth to try again.');
  process.exitCode = 1;
}, 300_000);

server.listen(8888, '127.0.0.1', () => console.log('Open this URL to connect Spotify:\n' + authorize.href));
