import { getCollection } from 'astro:content';
import pending from '../../../photos-cli/pending.json';

// Only acknowledge a removal in a build that no longer references the photo.
export async function GET() {
  const photos = await getCollection('photos');
  const collections = await getCollection('photoCollections');
  const active = new Set([...photos.map((p) => p.data.id), ...collections.flatMap((c) => c.data.photos)]);
  const receipts = Object.entries<{ token: string }>(pending).map(([id, entry]) => {
    if (active.has(id)) throw new Error(`Cannot prune active photo ${id}`);
    return [id, entry.token];
  });
  return Response.json(Object.fromEntries(receipts));
}
