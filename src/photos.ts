import { z } from 'astro/zod';

const id = z.string().regex(/^[a-f0-9]{12,64}$/);
const dimension = z.number().int().positive();
const image = z.object({ width: dimension, height: dimension, bytes: dimension, format: z.literal('webp') });
export const photoSchema = z
  .object({
    id,
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    takenAt: z.union([z.iso.date(), z.iso.datetime({ offset: true })]).optional(),
    uploadedAt: z.iso.datetime({ offset: true }),
    alt: z.string().optional(),
    caption: z.string().trim().default(''),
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
    sort: z.enum(['manual', 'takenAt-asc', 'takenAt-desc', 'uploadedAt-desc']).default('manual'),
    photos: z.array(id),
  })
  .refine((a) => new Set(a.photos).size === a.photos.length, 'Duplicate photo in album')
  .refine((a) => !a.cover || a.photos.includes(a.cover), 'Cover must belong to the album');

export type Photo = z.infer<typeof photoSchema>;
type Album = z.infer<typeof albumSchema>;

export function cameraSettings(exif: Photo['exif'] = {}) {
  const rows: [string, string][] = [];
  const camera = exif.camera?.replaceAll('\0', '').trim();
  const lens = exif.lens?.replaceAll('\0', '').trim();
  if (camera) rows.push(['Camera', camera]);
  if (lens) rows.push(['Lens', lens]);

  const positive = (value: number) => Number.isFinite(value) && value > 0;
  const focalLength = Number(exif.focalLength);
  const aperture = Number(exif.aperture);
  const seconds = Number(exif.shutterSpeed);
  const iso = Number(exif.iso);
  if (positive(focalLength)) rows.push(['Focal length', `${focalLength} mm`]);
  if (positive(aperture)) rows.push(['Aperture', `f/${aperture}`]);
  if (positive(seconds)) {
    const denominator = Math.round(1 / seconds);
    const speed = denominator > 1 && Math.abs(seconds * denominator - 1) < 0.001 ? `1/${denominator}` : seconds;
    rows.push(['Shutter speed', `${speed} s`]);
  }
  if (positive(iso)) rows.push(['ISO', String(iso)]);
  return rows;
}

type PhotoAlbum = Pick<Album, 'title' | 'draft'> & { id: string; photos: Photo[] };

export function orderedAlbums<T extends { id: string }>(albums: T[], order: string[]) {
  const remaining = new Map(albums.map((album) => [album.id, album]));
  const selected: T[] = [];
  for (const slug of order) {
    const album = remaining.get(slug);
    if (!album) continue;
    selected.push(album);
    remaining.delete(slug);
  }
  return [...selected, ...remaining.values()];
}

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
    const delta = time(a) - time(b);
    return album.sort === 'takenAt-asc' ? delta : -delta;
  });
}
