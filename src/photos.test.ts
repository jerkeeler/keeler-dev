import assert from 'node:assert/strict';
import { test } from 'node:test';
import { albumSchema, imageUrl, orderedPhotos, photoSchema, recentPhotos } from './photos.ts';

const image = { width: 320, height: 240, bytes: 7000, format: 'webp' };
function photo(id: string, filename: string, uploadedAt: string, takenAt?: string) {
  return photoSchema.parse({
    id,
    sha256: id.padEnd(64, '0'),
    filename,
    uploadedAt,
    takenAt,
    original: { ...image, format: 'jpeg' },
    preview: image,
    thumbnail: image,
  });
}

const a = photo('aaaaaaaaaaaa', 'IMG10.jpg', '2026-02-01T01:00:00Z', '2024-01-01');
const b = photo('bbbbbbbbbbbb', 'IMG2.jpg', '2026-01-01T01:00:00Z', '2025-01-01');
const c = photo('cccccccccccc', 'IMG3.jpg', '2025-05-01T01:00:00Z');
const photos = new Map([c, b, a].map((entry) => [entry.id, entry]));
const album = { title: 'Gardens', createdAt: '2026-01-01', photos: [a.id, c.id, b.id] };

test('recent photos use capture time, fall back to upload time and link shared photos once', () => {
  const gardens = { id: 'gardens', title: 'Gardens', photos: [a, b], draft: false };
  const oldest = photo('dddddddddddd', 'IMG4.jpg', '2026-02-02T00:00:00Z', '2023-01-01');
  const favorites = { ...gardens, id: 'favorites', title: 'Favorites', photos: [oldest, b, c] };
  assert.deepEqual(recentPhotos([gardens, favorites]), [
    { albumId: 'favorites', albumTitle: 'Favorites', photo: c },
    { albumId: 'gardens', albumTitle: 'Gardens', photo: b },
    { albumId: 'gardens', albumTitle: 'Gardens', photo: a },
  ]);
  assert.deepEqual(gardens.photos, [a, b]);
});

test('recent photos omit drafts and handle fewer than three public photos', () => {
  const draft = { id: 'draft', title: 'Draft', photos: [a, b, c], draft: true };
  assert.deepEqual(recentPhotos([draft]), []);
  assert.deepEqual(recentPhotos([{ ...draft, id: 'one', title: 'One', draft: false, photos: [a] }]), [
    { albumId: 'one', albumTitle: 'One', photo: a },
  ]);
});

test('manual order follows the album file and other sorts leave it unchanged', () => {
  for (const [sort, expected] of [
    [undefined, [a, c, b]],
    ['manual', [a, c, b]],
    ['filename-asc', [b, c, a]],
    ['takenAt-asc', [a, b, c]],
    ['takenAt-desc', [c, b, a]],
    ['uploadedAt-desc', [a, b, c]],
  ] as const) {
    assert.deepEqual(orderedPhotos(albumSchema.parse({ ...album, sort }), photos), expected);
  }
  assert.deepEqual(album.photos, [a.id, c.id, b.id]);
});

test('missing or duplicate members, invalid IDs and unrelated covers fail validation', () => {
  assert.throws(() => orderedPhotos(albumSchema.parse(album), new Map()), /Missing photo/);
  assert.throws(() => albumSchema.parse({ ...album, cover: 'dddddddddddd' }));
  assert.throws(() => albumSchema.parse({ ...album, photos: [a.id, a.id] }));
  assert.throws(() => photoSchema.parse({ ...a, id: b.id }));
});

test('R2 paths are independent of the album and display filename', () => {
  assert.equal(imageUrl(a, 'original'), 'https://images.keeler.dev/photos/aaaaaaaaaaaa/original.jpg');
  assert.equal(imageUrl(a, 'preview'), 'https://images.keeler.dev/photos/aaaaaaaaaaaa/preview.webp');
  assert.equal(imageUrl(c, 'thumbnail'), 'https://images.keeler.dev/photos/cccccccccccc/thumbnail.webp');
});
