import { refreshAccessToken, type Credentials } from './oauth.ts';

const trackLimit = 4;
type Track = { title: string; subtitle: string; url: string; image: string };
type Play = {
  played_at: string;
  track: {
    name: string;
    artists: { id: string; name: string }[];
    external_urls: { spotify: string };
    album: { images: { url: string; width: number }[] };
  } | null;
};

const fallbackTracks: Track[] = [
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

export function musicGrid(tracks: Track[]): Track[] {
  const urls = new Set(tracks.map(({ url }) => url));
  return [...tracks, ...fallbackTracks.filter(({ url }) => !urls.has(url))].slice(0, trackLimit);
}

function selectTracks(plays: Play[]): Track[] {
  const tracks = new Map<string, Track>();
  const artists = new Set<string>();
  const selected = new Set<string>();

  for (const { track } of plays.sort((a, b) => Date.parse(b.played_at) - Date.parse(a.played_at))) {
    const artist = track?.artists?.[0];
    const url = track?.external_urls?.spotify;
    if (!track?.name || !artist?.id || !artist.name) continue;
    if (!url?.startsWith('https://open.spotify.com/track/') || tracks.has(url)) continue;

    const images = track.album?.images?.filter(({ url }) => url.startsWith('https://i.scdn.co/image/'));
    const image = images?.findLast(({ width }) => width >= 300) ?? images?.[0];
    if (!image) continue;

    tracks.set(url, { title: track.name, subtitle: artist.name, url, image: image.url });
    if (artists.has(artist.id)) continue;
    artists.add(artist.id);
    selected.add(url);
    if (selected.size === trackLimit) break;
  }

  // Fill any gaps with repeat artists, then restore playback order.
  for (const url of tracks.keys()) {
    if (selected.size === trackLimit) break;
    selected.add(url);
  }
  return [...tracks.values()].filter(({ url }) => selected.has(url));
}

export async function getRecentTracks(credentials: Credentials): Promise<Track[]> {
  if (process.env.NETLIFY && process.env.CONTEXT !== 'production') return [];
  try {
    const accessToken = await refreshAccessToken('spotify', credentials);
    if (!accessToken) return [];

    const response = await fetch('https://api.spotify.com/v1/me/player/recently-played?limit=50', {
      headers: { Authorization: `Bearer ${accessToken}` },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`Spotify playback request returned ${response.status}`);
    const { items }: { items: Play[] } = await response.json();
    return selectTracks(items);
  } catch {
    console.warn('Spotify unavailable. Using the fallback tracks.');
    return [];
  }
}
