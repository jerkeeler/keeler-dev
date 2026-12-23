import { readFile, writeFile } from 'node:fs/promises';

type SpotifyApp = { clientId: string; clientSecret: string };
type Artist = { name: string; url: string; image?: string };
type SpotifyArtist = {
  name: string;
  external_urls: { spotify: string };
  images: { url: string; width: number }[];
};

export async function saveRefreshToken(token: string, file = '.env') {
  const env = await readFile(file, 'utf8');
  const key = /^SPOTIFY_REFRESH_TOKEN=.*$/m;
  const line = `SPOTIFY_REFRESH_TOKEN=${token}`;
  await writeFile(file, key.test(env) ? env.replace(key, () => line) : `${env}\n${line}\n`, { mode: 0o600 });
}

export async function requestTokens(app: SpotifyApp, grant: Record<string, string>) {
  const credentials = Buffer.from(`${app.clientId}:${app.clientSecret}`).toString('base64');
  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { Authorization: `Basic ${credentials}` },
    body: new URLSearchParams(grant),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`Spotify token request returned ${response.status}`);
  const tokens = await response.json();
  if (!tokens.access_token) throw new Error('Spotify returned no access token');
  return tokens as { access_token: string; refresh_token?: string };
}

export async function getTopArtists({
  clientId,
  clientSecret,
  refreshToken,
}: Partial<SpotifyApp> & { refreshToken?: string }): Promise<Artist[]> {
  if (!clientId || !clientSecret || !refreshToken) return [];

  try {
    const tokens = await requestTokens(
      { clientId, clientSecret },
      {
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }
    );
    if (tokens.refresh_token && tokens.refresh_token !== refreshToken) {
      if (process.env.NETLIFY)
        console.warn(
          'Spotify rotated the refresh token. Reconnect and update SPOTIFY_REFRESH_TOKEN before the next build.'
        );
      else await saveRefreshToken(tokens.refresh_token);
    }

    const response = await fetch('https://api.spotify.com/v1/me/top/artists?time_range=short_term&limit=3', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`Spotify artists request returned ${response.status}`);
    const { items }: { items: SpotifyArtist[] } = await response.json();
    return items
      .slice(0, 3)
      .filter((artist) => artist.name && artist.external_urls?.spotify?.startsWith('https://open.spotify.com/artist/'))
      .map((artist) => {
        const images = artist.images?.filter((image) => image.url.startsWith('https://i.scdn.co/image/')) ?? [];
        const image = images.findLast((image) => image.width >= 300) ?? images[0];
        return { name: artist.name, url: artist.external_urls.spotify, image: image?.url };
      });
  } catch {
    console.warn('Spotify unavailable. Using the manual Music links.');
    return [];
  }
}
