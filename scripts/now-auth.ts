import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { requestTokens, saveRefreshToken } from '../src/oauth.ts';

const provider = process.argv[2];
if (provider !== 'strava' && provider !== 'spotify') throw new Error('Expected strava or spotify');
const prefix = provider.toUpperCase();
const name = provider === 'strava' ? 'Strava' : 'Spotify';
const clientId = process.env[`${prefix}_CLIENT_ID`];
const clientSecret = process.env[`${prefix}_CLIENT_SECRET`];
if (!clientId || !clientSecret) {
  console.error(`Set ${prefix}_CLIENT_ID and ${prefix}_CLIENT_SECRET in .env first.`);
  process.exit(1);
}

const redirect = 'http://127.0.0.1:8888/callback';
const scope = provider === 'strava' ? 'activity:read_all' : 'user-top-read user-read-recently-played';
const state = randomBytes(32).toString('hex');
const authorize = new URL(
  provider === 'strava' ? 'https://www.strava.com/oauth/authorize' : 'https://accounts.spotify.com/authorize'
);
authorize.search = new URLSearchParams({
  client_id: clientId,
  response_type: 'code',
  redirect_uri: redirect,
  scope,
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
    if (provider === 'strava' && !searchParams.get('scope')?.split(',').includes(scope)) {
      throw new Error('Missing activity permission');
    }
    const tokens = await requestTokens(
      provider,
      { clientId, clientSecret },
      {
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirect,
      }
    );
    if (!tokens.refresh_token) throw new Error('Missing refresh token');
    saveRefreshToken(provider, tokens.refresh_token);
    response.end(`${name} connected. You can close this tab.`);
    console.log(`Saved ${prefix}_REFRESH_TOKEN in .env.`);
  } catch {
    response.writeHead(400).end(`Could not connect ${name}. Check your app settings and permissions, then try again.`);
    console.error(`${name} authorization failed. Check the redirect URI, permissions and credentials.`);
    process.exitCode = 1;
  }
});

const timeout = setTimeout(() => {
  server.close();
  console.error(`Sign-in timed out. Run npm run ${provider}:auth to try again.`);
  process.exitCode = 1;
}, 300_000);

server.listen(8888, '127.0.0.1', () => console.log(`Open this URL to connect ${name}:\n` + authorize.href));
