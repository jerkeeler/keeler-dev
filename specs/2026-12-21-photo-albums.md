# Public photo albums

## Goal

Publish albums at `/photos` and `/photos/<slug>` without growing Git history with image files. A photographer can add to Longwood Gardens across trips, reorder the photos by editing JSON, and reuse a photo in Favorites.

## Plan

- Order the album index by slug in `src/content/album-order.json`. Append unlisted albums newest first without changing the order of photos or the homepage selection.
- Derive download names from the R2 URL. Show a lightbox info button beside zoom for photos with camera settings. Display only the camera, lens, focal length, aperture, shutter speed and ISO when available.
- Store one JSON file per photo and one per album in separate Astro content collections. Identify the source by SHA-256 and use a unique prefix of at least 12 characters as its ID. Derive URLs from the ID so changing album membership never moves an image.
- Keep manual order by default. Append imports in argument order and use content hash order within each directory. Support capture date in either direction and upload date descending. A cover must belong to its album. Fall back to the first displayed photo.
- Accept only JPEG sources. Warn about PNG and WebP files and import the rest.
- Discard source filenames. Use IDs or unique hash prefixes for selection and `<id>-original.<ext>` for downloads. Start each caption empty and preserve manual edits.
- Deduplicate sources before processing. Run up to eight concurrent photo imports by default, allow `--workers` to override the limit and serialize metadata writes in input order.
- Put a uv project in `photos-cli/`. Use Click, boto3, python-dotenv and ImageMagick. Keep secrets local. Upload an unscaled download, a 2400px WebP preview and a 480px WebP thumbnail under `photos/<id>/` on R2. Strip GPS and serial numbers from every variant, then add the author, copyright and license as EXIF and IPTC (XMP) metadata so credit travels with downloads. Keep only selected camera settings in Git.
- Use the optional caption for both lightbox text and image alt text. When it is empty, use `<album name> cover photo` for the cover and label individual photo links with the album and photo number.
- Allow empty captions during normal verification. In strict mode, report each photo without a nonblank caption and exit with an error.
- Support create, add, list, remove, delete, verify and prune. Check every selector before mutating a batch. Preserve shared photos and captions. Report missing and unexpected objects without deleting unknown files.
- Queue the last removal in Git. Publish a removal receipt with the static site. Require the same receipt on keeler.dev and no local references before deleting the three objects. Retry partial failures. Let Cloudflare expire cached copies.
- Use the existing site layout and lazy thumbnails. Open previews in a native dialog with no gallery dependency. Keep ordinary preview links usable without JavaScript. Keep the index album-only. Skip empty and draft albums. Drafts do not protect public objects.
- Support arrow keys, swipe navigation, zoom and pan, touch dismissal, captions, camera settings and original downloads. Use I to toggle camera settings and Z to toggle zoom. Escape dismisses the topmost panel. Return focus to the thumbnail on close.
- Show up to three distinct photos below Recent Posts on the homepage. Use capture time, fall back to upload time, and link to the photo in its first public album. Hide the section when no photos qualify.
- Say "collections" in text that visitors see, because the photographer adds to them over time. Say "album" in code, content paths, the CLI and docs.
- Use `images.keeler.dev` for public delivery. No cache purge or private albums.

## Verification

Exercise the CLI with real images and a simulated S3 service, including EXIF privacy, idempotency, ambiguous prefixes, concurrent imports, shared references, stale deployments and failed requests. Test the Astro metadata contract and ordering. Build with and without fixture albums, then inspect desktop and mobile network requests and downloads. Run Black, pytest, the Node tests, Astro checks and the production build.

## Local preview

Album covers and Recent Photos use thumbnails on mobile and lightbox previews on hover-capable screens at least 768px wide. Album grids always use thumbnails.

![Longwood Gardens cover, album and lightbox on mobile](2026-12-21-photo-albums.webp)

![Recent Photos below Recent Posts on the homepage](2026-12-21-recent-photos.webp)

![Photo information in the lightbox](2026-12-21-photo-info.webp)
