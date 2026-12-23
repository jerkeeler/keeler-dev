import { refreshAccessToken, type Credentials } from './oauth.ts';

const artistLimit = 4;

type Artist = { name: string; url: string; image?: string };
type SpotifyArtist = {
  name: string;
  external_urls: { spotify: string };
  images: { url: string; width: number }[];
};

export async function getTopArtists(credentials: Credentials): Promise<Artist[]> {
  if (process.env.NETLIFY && process.env.CONTEXT !== 'production') return [];
  try {
    const accessToken = await refreshAccessToken('spotify', credentials);
    if (!accessToken) return [];

    const response = await fetch(
      `https://api.spotify.com/v1/me/top/artists?time_range=short_term&limit=${artistLimit}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!response.ok) throw new Error(`Spotify artists request returned ${response.status}`);
    const { items }: { items: SpotifyArtist[] } = await response.json();
    return items
      .slice(0, artistLimit)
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
