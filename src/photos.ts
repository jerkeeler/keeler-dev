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
    caption: z.string().trim().default(''),
    exif: z.record(z.string(), z.string()).optional(),
    thumbnail: image,
    preview: image,
    original: image.extend({ format: z.enum(['jpeg', 'webp', 'png']) }),
  })
  .refine((p) => p.sha256.startsWith(p.id), 'Photo ID must match its source hash');

export const collectionSchema = z
  .object({
    title: z.string().min(1),
    createdAt: z.iso.date(),
    description: z.string().optional(),
    draft: z.boolean().default(false),
    cover: id.optional(),
    sort: z.enum(['manual', 'takenAt-asc', 'takenAt-desc', 'uploadedAt-desc']).default('manual'),
    photos: z.array(id),
  })
  .refine((c) => new Set(c.photos).size === c.photos.length, 'Duplicate photo in collection')
  .refine((c) => !c.cover || c.photos.includes(c.cover), 'Cover must belong to the collection');

export type Photo = z.infer<typeof photoSchema>;
type Collection = z.infer<typeof collectionSchema>;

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

type PhotoCollection = Pick<Collection, 'title' | 'draft'> & { id: string; photos: Photo[] };

export function orderedCollections<T extends { id: string }>(collections: T[], order: string[]) {
  const remaining = new Map(collections.map((collection) => [collection.id, collection]));
  const selected: T[] = [];
  for (const slug of order) {
    const collection = remaining.get(slug);
    if (!collection) continue;
    selected.push(collection);
    remaining.delete(slug);
  }
  return [...selected, ...remaining.values()];
}

export function recentPhotos(collections: PhotoCollection[]) {
  const unique = new Map<string, { collectionId: string; collectionTitle: string; photo: Photo }>();
  for (const collection of collections) {
    if (collection.draft) continue;
    for (const photo of collection.photos) {
      if (unique.has(photo.id)) continue;
      unique.set(photo.id, { collectionId: collection.id, collectionTitle: collection.title, photo });
    }
  }
  const time = (photo: Photo) => Date.parse(photo.takenAt ?? photo.uploadedAt);
  return [...unique.values()].sort((a, b) => time(b.photo) - time(a.photo)).slice(0, 3);
}

export function orderedPhotos(collection: Collection, photos: Map<string, Photo>) {
  const entries = collection.photos.map((id) => {
    const photo = photos.get(id);
    if (!photo) throw new Error(`Missing photo ${id} in ${collection.title}`);
    return photo;
  });
  if (collection.sort === 'manual') return entries;
  const time = (photo: Photo) =>
    Date.parse(collection.sort === 'uploadedAt-desc' ? photo.uploadedAt : (photo.takenAt ?? photo.uploadedAt));
  return entries.sort((a, b) => {
    const delta = time(a) - time(b);
    return collection.sort === 'takenAt-asc' ? delta : -delta;
  });
}
