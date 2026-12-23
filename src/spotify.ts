import { refreshAccessToken, type Credentials } from './oauth.ts';

const musicLimit = 4;
type MusicItem = { title: string; subtitle: string; url: string; image: string };
type Image = { url: string; width: number };
type Artist = { name: string; external_urls: { spotify: string }; images: Image[] };
type Play = {
  played_at: string;
  track: {
    name: string;
    artists: { id: string; name: string }[];
    external_urls: { spotify: string };
    album: { images: Image[] };
  } | null;
};

const fallbackTracks: MusicItem[] = [
  {
    title: 'Misery Business',
    subtitle: 'Paramore',
    url: 'https://open.spotify.com/track/6SpLc7EXZIPpy0sVko0aoU',
    image: 'https://i.scdn.co/image/ab67616d00001e02bee754528c08d5ff6799a1eb',
  },
  {
    title: 'Back Pocket',
    subtitle: 'Vulfpeck',
    url: 'https://open.spotify.com/track/0tLwe28zupkUQMpoXIDgX2',
    image: 'https://i.scdn.co/image/ab67616d00001e02ba94b5ac9a0771550fe81682',
  },
  {
    title: 'DDU-DU DDU-DU',
    subtitle: 'BLACKPINK',
    url: 'https://open.spotify.com/track/4lQsB3ERTWSNaAN1IkuNRl',
    image: 'https://i.scdn.co/image/ab67616d00001e02bfd46639322b597331d9ecef',
  },
  {
    title: 'How It’s Done',
    subtitle: 'HUNTR/X',
    url: 'https://open.spotify.com/track/3RXUgPNIbUgFxsDWuBQEt6',
    image: 'https://i.scdn.co/image/ab67616d00001e024dcb6c5df15cf74596ab25a4',
  },
];

export function musicGrid(items: MusicItem[]): MusicItem[] {
  const urls = new Set(items.map(({ url }) => url));
  return [...items, ...fallbackTracks.filter(({ url }) => !urls.has(url))].slice(0, musicLimit);
}

function artwork(images: Image[] = []) {
  const trusted = images.filter(({ url }) => url.startsWith('https://i.scdn.co/image/'));
  return (trusted.findLast(({ width }) => width >= 300) ?? trusted[0])?.url;
}

async function fetchItems<T>(path: string, accessToken: string): Promise<T[]> {
  try {
    const response = await fetch(`https://api.spotify.com/v1/me/${path}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`Spotify request returned ${response.status}`);
    const { items } = await response.json();
    return Array.isArray(items) ? items : [];
  } catch {
    console.warn(`Could not load Spotify ${path}.`);
    return [];
  }
}

export async function getMusic(credentials: Credentials): Promise<MusicItem[]> {
  if (process.env.NETLIFY && process.env.CONTEXT !== 'production') return [];
  const music = new Map<string, MusicItem>();
  try {
    const token = await refreshAccessToken('spotify', credentials);
    if (!token) return [];

    const artists = await fetchItems<Artist>(`top/artists?time_range=short_term&limit=${musicLimit}`, token);
    for (const artist of artists) {
      const url = artist?.external_urls?.spotify;
      if (!artist?.name || !url?.startsWith('https://open.spotify.com/artist/')) continue;
      const image = artwork(artist.images);
      if (!image) continue;
      music.set(url, { title: artist.name, subtitle: 'Top artist · 4 weeks', url, image });
      if (music.size === musicLimit) return [...music.values()];
    }

    const plays = await fetchItems<Play>('player/recently-played?limit=50', token);
    for (const { track } of plays.sort((a, b) => Date.parse(b.played_at) - Date.parse(a.played_at))) {
      const artist = track?.artists?.[0]?.name;
      const url = track?.external_urls?.spotify;
      if (!track?.name || !artist || !url?.startsWith('https://open.spotify.com/track/')) continue;
      const image = artwork(track.album?.images);
      if (!image) continue;
      music.set(url, { title: track.name, subtitle: artist, url, image });
      if (music.size === musicLimit) break;
    }
  } catch {
    console.warn('Spotify unavailable. Using the fallback tracks.');
  }
  return [...music.values()];
}
