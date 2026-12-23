import { readFileSync, writeFileSync } from 'node:fs';

type Provider = 'spotify' | 'strava';
type App = { clientId: string; clientSecret: string };
export type Credentials = Partial<App> & {
  refreshToken?: string;
  onRotate?: (token: string) => Promise<void>;
};

export function saveRefreshToken(provider: Provider, token: string, file = '.env') {
  if (!token || /[\r\n]/.test(token)) throw new Error('Invalid refresh token');
  // Keep the read and write together if both providers rotate tokens during a build.
  const env = readFileSync(file, 'utf8');
  const key = `${provider.toUpperCase()}_REFRESH_TOKEN`;
  const current = new RegExp(`^${key}=.*$`, 'm');
  const line = `${key}=${token}`;
  writeFileSync(file, current.test(env) ? env.replace(current, () => line) : `${env}\n${line}\n`, { mode: 0o600 });
}

export async function requestTokens(provider: Provider, app: App, grant: Record<string, string>) {
  const spotify = provider === 'spotify';
  const endpoint = spotify ? 'https://accounts.spotify.com/api/token' : 'https://www.strava.com/oauth/token';
  const headers = new Headers();
  const body = new URLSearchParams(grant);
  if (spotify) {
    const credentials = Buffer.from(`${app.clientId}:${app.clientSecret}`).toString('base64');
    headers.set('Authorization', `Basic ${credentials}`);
  } else {
    body.set('client_id', app.clientId);
    body.set('client_secret', app.clientSecret);
  }
  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`${provider} token request returned ${response.status}`);
  const tokens = await response.json();
  if (!tokens.access_token) throw new Error('Missing access token');
  return tokens as { access_token: string; refresh_token?: string };
}

export async function refreshAccessToken(
  provider: Provider,
  { clientId, clientSecret, refreshToken, onRotate }: Credentials
) {
  if (!clientId || !clientSecret || !refreshToken) return;

  const tokens = await requestTokens(
    provider,
    { clientId, clientSecret },
    {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }
  );
  if (tokens.refresh_token && tokens.refresh_token !== refreshToken) {
    if (onRotate) {
      await onRotate(tokens.refresh_token);
    } else if (process.env.NETLIFY) {
      console.warn(`Reconnect ${provider} and update ${provider.toUpperCase()}_REFRESH_TOKEN before the next build.`);
    } else {
      saveRefreshToken(provider, tokens.refresh_token);
    }
  }
  return tokens.access_token;
}
