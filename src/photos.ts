import { z } from 'astro/zod';

const id = z.string().regex(/^[a-f0-9]{12,64}$/);
const dimension = z.number().int().positive();
const image = z.object({ width: dimension, height: dimension, bytes: dimension, format: z.literal('webp') });
export const photoSchema = z
  .object({
    id,
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    filename: z.string().min(1),
    takenAt: z.union([z.iso.date(), z.iso.datetime({ offset: true })]).optional(),
    uploadedAt: z.iso.datetime({ offset: true }),
    alt: z.string().optional(),
    caption: z.string().optional(),
    exif: z.record(z.string(), z.string()).optional(),
    thumbnail: image,
    preview: image,
    original: image.extend({ format: z.enum(['jpeg', 'webp', 'png']) }),
  })
  .refine((p) => p.sha256.startsWith(p.id), 'Photo ID must match its source hash');

export const albumSchema = z
  .object({
    title: z.string().min(1),
    createdAt: z.iso.date(),
    description: z.string().optional(),
    draft: z.boolean().default(false),
    cover: id.optional(),
    sort: z.enum(['manual', 'filename-asc', 'takenAt-asc', 'takenAt-desc', 'uploadedAt-desc']).default('manual'),
    photos: z.array(id),
  })
  .refine((a) => new Set(a.photos).size === a.photos.length, 'Duplicate photo in album')
  .refine((a) => !a.cover || a.photos.includes(a.cover), 'Cover must belong to the album');

export type Photo = z.infer<typeof photoSchema>;
type Album = z.infer<typeof albumSchema>;
const filenames = new Intl.Collator('en', { numeric: true });

type PhotoAlbum = Pick<Album, 'title' | 'draft'> & { id: string; photos: Photo[] };

export function recentPhotos(albums: PhotoAlbum[]) {
  const unique = new Map<string, { albumId: string; albumTitle: string; photo: Photo }>();
  for (const album of albums) {
    if (album.draft) continue;
    for (const photo of album.photos) {
      if (unique.has(photo.id)) continue;
      unique.set(photo.id, { albumId: album.id, albumTitle: album.title, photo });
    }
  }
  const time = (photo: Photo) => Date.parse(photo.takenAt ?? photo.uploadedAt);
  return [...unique.values()].sort((a, b) => time(b.photo) - time(a.photo)).slice(0, 3);
}

export function orderedPhotos(album: Album, photos: Map<string, Photo>) {
  const entries = album.photos.map((id) => {
    const photo = photos.get(id);
    if (!photo) throw new Error(`Missing photo ${id} in ${album.title}`);
    return photo;
  });
  if (album.sort === 'manual') return entries;
  const time = (photo: Photo) =>
    Date.parse(album.sort === 'uploadedAt-desc' ? photo.uploadedAt : (photo.takenAt ?? photo.uploadedAt));
  return entries.sort((a, b) => {
    const byName = filenames.compare(a.filename, b.filename);
    if (album.sort === 'filename-asc') return byName;
    const delta = time(a) - time(b);
    return (album.sort === 'takenAt-asc' ? delta : -delta) || byName;
  });
}

export function imageUrl(photo: Photo, variant: 'original' | 'thumbnail' | 'preview') {
  const format = photo[variant].format;
  return `https://images.keeler.dev/photos/${photo.id}/${variant}.${format === 'jpeg' ? 'jpg' : format}`;
}
