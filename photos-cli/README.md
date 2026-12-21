# Photo collections

Run these commands from `photos-cli/`. The CLI writes JSON to `../src/content/` and uploads photos directly to Cloudflare R2. Astro builds the gallery from Git. Netlify needs no R2 credentials.

## Install

Install [uv](https://docs.astral.sh/uv/), Python 3.12 or newer, ImageMagick 7 with WebP support, and libjpeg-turbo for `jpegtran`. On macOS with Homebrew, run the following commands.

```fish
brew install uv imagemagick jpeg-turbo
uv sync --locked
magick -version
jpegtran -version
cp -n .env.example .env
uv run photos --help
```

If Homebrew keeps `jpegtran` off your PATH, run `fish_add_path (brew --prefix jpeg-turbo)/bin`.

## Configure R2 after review

1. Create a dedicated R2 Standard bucket. Connect [images.keeler.dev as its public custom domain](https://developers.cloudflare.com/r2/buckets/public-buckets/). Leave r2.dev disabled.
2. Create [S3 credentials](https://developers.cloudflare.com/r2/api/tokens/) with Object Read & Write access limited to that bucket. Put the account ID, access key ID, secret access key and bucket name in `photos-cli/.env`. The CLI uses python-dotenv. Shell variables take precedence. Never commit credentials.
3. Set the bucket's [CORS policy](https://developers.cloudflare.com/r2/buckets/cors/) so the download button can fetch the original. The following policy allows production. Add your local Astro origin when testing real downloads locally.

```json
[
  {
    "AllowedOrigins": ["https://keeler.dev"],
    "AllowedMethods": ["GET"]
  }
]
```

The upload makes all three files publicly accessible as soon as the bucket has a public domain. A draft collection only hides the page. Keep private images out of the bucket.

## Publish a collection

```fish
uv run photos create longwood-gardens --title "Longwood Gardens"
uv run photos add longwood-gardens ~/Pictures/Longwood --dry-run
uv run photos add longwood-gardens ~/Pictures/Longwood
uv run photos add longwood-gardens ~/Pictures/Spring --date 2026-05-02 --workers 4
uv run photos list
uv run photos list longwood-gardens
uv run photos create favorites --title Favorites
uv run photos add favorites --id a8f32c91d842 b71e28f93c12
uv run photos verify
```

Use IDs from `list`. Imports accept individual files or directories of single-frame JPEG, PNG and WebP photos. The CLI reads one directory level. It appends photos in argument order and sorts each directory by content hash. Pass individual paths in your preferred order or rearrange the IDs in the collection JSON.

`add` processes and uploads up to eight photos at once. Use `--workers 1` for serial imports or lower the worker count if memory or bandwidth is limited. The CLI saves successful uploads in order even if another photo fails. Fix the error and rerun the import to append missing photos. Repeated imports skip identical files and preserve your edits.

Keep the source files outside this repository. The CLI never edits them. It hashes the source bytes with SHA-256 and uses a unique prefix as the photo ID. R2 stores the full-resolution download and 480px and 2400px WebP copies under `photos/<id>/`. The longest edge determines the size. Small images keep their dimensions. The CLI strips GPS and serial numbers, then writes Jeremy Keeler as the EXIF artist and a CC BY-NC 4.0 copyright notice to all three files. It copies JPEG coefficients and preserves orientation, and re-encodes PNG and WebP downloads losslessly.

The CLI discards source names. The lightbox download uses `<id>-original.<ext>`. Edit the optional `caption` in `src/content/photos/<id>.json` to set both the lightbox caption and image alt text. Without a caption, collection covers use `<collection name> cover photo`. Other images have empty alt text, and their links identify the collection and photo number.

Check capture times and camera details before committing. The CLI reads the EXIF capture time, assumes UTC when the offset is missing, and uses `--date` if the timestamp is missing or invalid. Date sorts fall back to upload time.

To order the collection index, list collection slugs in `src/content/collection-order.json`, for example `["longwood-gardens", "favorites"]`. The index shows these collections first, then appends unlisted collections by creation date, newest first. It skips missing slugs and repeats. Use `[]` to show all collections newest first.

Edit `src/content/collections/<slug>.json` to change `title`, `description`, `draft`, `cover` or `sort`. A cover must be an ID in the collection. Otherwise omit the field to use the first displayed photo.

| Sort               | Display order                            |
| ------------------ | ---------------------------------------- |
| `manual` (default) | IDs in the `photos` array, in file order |
| `takenAt-asc`      | Oldest capture first                     |
| `takenAt-desc`     | Newest capture first                     |
| `uploadedAt-desc`  | Newest upload first                      |

Run `npm run dev` from the repository root. Review `/photos` and `/photos/longwood-gardens`. Commit the collection and photo JSON together. The production build excludes drafts and empty collections.

## Remove photos

```fish
uv run photos remove longwood-gardens a8f32c91d842 b71e28f93c12 --dry-run
uv run photos remove longwood-gardens a8f32c91d842 b71e28f93c12
uv run photos delete b71e28f93c12
```

Use IDs or unique hash prefixes. Ambiguous prefixes abort the batch. `remove` affects one collection. `delete` affects every collection. Both prompt before writing. The last removal queues the photo in `photos-cli/pending.json` and removes its metadata. Reimporting the source cancels the queued deletion.

Commit and deploy those changes together. After production updates, run these commands from the current checkout.

```fish
uv run photos prune --dry-run
uv run photos prune
uv run photos verify
```

The dry run checks the live site's removal receipts. Pruning checks R2 source hashes before deleting each photo's three objects. It leaves unknown objects alone. Retry interrupted deletions by running prune again. Commit the updated queue. Cached copies expire naturally. Restoring old metadata after pruning requires uploading the source files again.

`verify` checks collection references and compares expected object keys and byte counts to R2. Investigate unexpected objects before deleting anything. Use `verify --local` to skip R2.

Captions are optional by default. Run `uv run photos verify --strict` to also require a nonblank caption on every photo. It lists the affected photo IDs and exits with status 1 if any captions are missing. Combine `--strict --local` to check metadata and captions offline.

## Develop

```fish
uv run pytest
uv run black --check src tests
```

The tests use local image tools and a simulated S3 bucket. Husky runs Black on staged Python files. Run `npm run format:photos` at the repository root to format all Python files.
