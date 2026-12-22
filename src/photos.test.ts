import assert from 'node:assert/strict';
import { test } from 'node:test';
import { albumSchema, cameraSettings, orderedAlbums, orderedPhotos, photoSchema, recentPhotos } from './photos.ts';
import { photoLicenseData } from './photoLicense.ts';
import { downloadName, imageUrl } from './photoUrls.ts';

const image = { width: 320, height: 240, bytes: 7000, format: 'webp' };
function photo(id: string, uploadedAt: string, takenAt?: string) {
  return photoSchema.parse({
    id,
    sha256: id.padEnd(64, '0'),
    uploadedAt,
    takenAt,
    original: { ...image, format: 'jpeg' },
    preview: image,
    thumbnail: image,
  });
}

const a = photo('aaaaaaaaaaaa', '2026-02-01T01:00:00Z', '2024-01-01');
const b = photo('bbbbbbbbbbbb', '2026-01-01T01:00:00Z', '2025-01-01');
const c = photo('cccccccccccc', '2025-05-01T01:00:00Z');
const photos = new Map([c, b, a].map((entry) => [entry.id, entry]));
const album = { title: 'Gardens', createdAt: '2026-01-01', photos: [a.id, c.id, b.id] };

test('the album index lists selected slugs first and appends the rest in their existing order', () => {
  const albums = ['newest', 'gardens', 'trails', 'favorites'].map((id) => ({ id }));
  const order = ['favorites', 'missing', 'gardens', 'favorites'];
  assert.deepEqual(
    orderedAlbums(albums, order).map((a) => a.id),
    ['favorites', 'gardens', 'newest', 'trails']
  );
  assert.deepEqual(orderedAlbums(albums, []), albums);
  assert.deepEqual(orderedAlbums([], order), []);
  assert.equal(albums[0].id, 'newest');
});

test('recent photos use capture time, fall back to upload time and link shared photos once', () => {
  const gardens = { id: 'gardens', title: 'Gardens', photos: [a, b], draft: false };
  const oldest = photo('dddddddddddd', '2026-02-02T00:00:00Z', '2023-01-01');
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

test('R2 paths are independent of the album and caption', () => {
  assert.equal(imageUrl(a, 'original'), 'https://images.keeler.dev/photos/aaaaaaaaaaaa/original.jpg');
  assert.equal(imageUrl(a, 'preview'), 'https://images.keeler.dev/photos/aaaaaaaaaaaa/preview.webp');
  assert.equal(imageUrl(c, 'thumbnail'), 'https://images.keeler.dev/photos/cccccccccccc/thumbnail.webp');
});

test('license data covers the displayed and linked URL of every photo', () => {
  const data = photoLicenseData([a, b]);
  assert.deepEqual(
    data.map((entry) => entry.contentUrl),
    [a, b].flatMap((entry) => [imageUrl(entry, 'thumbnail'), imageUrl(entry, 'preview')])
  );
  for (const entry of data) {
    assert.equal(entry['@type'], 'ImageObject');
    assert.equal(entry.creator.name, 'Jeremy Keeler');
    assert.equal(entry.license, 'https://creativecommons.org/licenses/by-nc/4.0/');
    assert.equal(entry.acquireLicensePage, 'https://keeler.dev/photos/license');
  }
  assert.deepEqual(photoLicenseData([]), []);
});

test('downloads use the content ID, variant and correct extension', () => {
  assert.equal(downloadName(imageUrl(a, 'original')), 'aaaaaaaaaaaa-original.jpg');
  assert.equal(downloadName(imageUrl(a, 'preview')), 'aaaaaaaaaaaa-preview.webp');
  assert.equal(downloadName(imageUrl(a, 'thumbnail')), 'aaaaaaaaaaaa-thumbnail.webp');
  assert.equal(
    downloadName('https://images.keeler.dev/photos/dfc973da43ee/original.jpg?v=1'),
    'dfc973da43ee-original.jpg'
  );
  for (const format of ['png', 'webp'] as const) {
    const photo = { ...a, original: { ...a.original, format } };
    assert.equal(downloadName(imageUrl(photo, 'original')), `aaaaaaaaaaaa-original.${format}`);
  }
});

test('the caption is the only photo description and defaults to empty', () => {
  assert.equal(a.caption, '');
  const edited = photoSchema.parse({ ...a, caption: 'Pink tulips', alt: 'Old description' });
  assert.equal(edited.caption, 'Pink tulips');
  assert.equal('alt' in edited, false);
});

test('camera settings clean padded labels and format exposure values for the lightbox', () => {
  assert.deepEqual(
    cameraSettings({
      camera: 'OM-5MarkII   ',
      lens: 'OM 12-45mm F4.0\0\0',
      focalLength: '45.0',
      aperture: '5.0',
      shutterSpeed: '0.0125',
      iso: '800',
    }),
    [
      ['Camera', 'OM-5MarkII'],
      ['Lens', 'OM 12-45mm F4.0'],
      ['Focal length', '45 mm'],
      ['Aperture', 'f/5'],
      ['Shutter speed', '1/80 s'],
      ['ISO', '800'],
    ]
  );
});

test('camera settings omit missing, invalid and unlisted fields', () => {
  assert.deepEqual(cameraSettings({ shutterSpeed: '0.4' }), [['Shutter speed', '0.4 s']]);
  assert.deepEqual(cameraSettings(), []);
  assert.deepEqual(cameraSettings({ camera: ' ', iso: '0', gps: 'private', aperture: 'unknown' }), []);
  assert.deepEqual(cameraSettings({ shutterSpeed: '2.5', focalLength: '30.2' }), [
    ['Focal length', '30.2 mm'],
    ['Shutter speed', '2.5 s'],
  ]);
});
