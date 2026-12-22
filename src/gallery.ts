import { getCollection } from 'astro:content';
import { orderedPhotos } from './photos';

export async function albums() {
  const [albums, photos] = await Promise.all([getCollection('albums'), getCollection('photos')]);
  const byId = new Map(photos.map(({ data }) => [data.id, data]));
  return albums
    .map(({ id, data }) => {
      const entries = orderedPhotos(data, byId);
      const cover = data.cover ? byId.get(data.cover)! : entries[0];
      return { ...data, id, photos: entries, cover };
    })
    .filter((album) => album.photos.length && (!album.draft || import.meta.env.DEV))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.title.localeCompare(b.title));
}
