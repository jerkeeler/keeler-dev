import json
import re
import shutil
import subprocess
from pathlib import Path
from uuid import uuid4

import click

PROJECT = Path(__file__).resolve().parents[2]
SORTS = ("manual", "filename-asc", "takenAt-asc", "takenAt-desc", "uploadedAt-desc")
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
PHOTO_ID = re.compile(r"[a-f0-9]{12,64}")


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    tmp.replace(path)


def read_entries(folder):
    return {p.stem: json.loads(p.read_text()) for p in sorted(folder.glob("*.json"))}


def natural(name):
    return [int(s) if s.isdigit() else s.lower() for s in re.split(r"(\d+)", name)]


class Catalog:
    def __init__(self):
        self.content = PROJECT.parent / "src/content"
        self.queue = PROJECT / "pending.json"
        self.albums = read_entries(self.content / "albums")
        self.photos = read_entries(self.content / "photos")
        self.pending = json.loads(self.queue.read_text())
        self.by_hash = {
            entry["sha256"]: pid
            for entries in (self.pending, self.photos)
            for pid, entry in entries.items()
        }

    def album(self, slug):
        if slug not in self.albums:
            raise click.ClickException(f"No album named {slug}")
        return self.albums[slug]

    def save_album(self, slug):
        write(self.content / "albums" / f"{slug}.json", self.albums[slug])

    def select(self, selectors, scope):
        selected = []
        for query in selectors:
            matches = (
                [query]
                if query in scope
                else [
                    pid
                    for pid in scope
                    if self.photos[pid]["filename"] == query
                    or self.photos[pid]["sha256"].startswith(query)
                ]
            )
            if len(matches) != 1:
                raise click.ClickException(
                    f"{query} matched {len(matches)} photos. Use a unique ID."
                )
            if matches[0] not in selected:
                selected.append(matches[0])
        return selected

    def identify(self, digest):
        if digest in self.by_hash:
            return self.by_hash[digest]
        for length in range(12, 65):
            pid = digest[:length]
            if pid not in self.photos and pid not in self.pending:
                return pid
        raise click.ClickException("Conflicting photo IDs")

    def attach(self, slug, photo):
        pid = photo["id"]
        if pid not in self.photos:
            write(self.content / "photos" / f"{pid}.json", photo)
            self.photos[pid] = photo
            self.by_hash[photo["sha256"]] = pid
        if pid in self.pending:
            del self.pending[pid]
            write(self.queue, self.pending)
        ids = self.album(slug)["photos"]
        if pid not in ids:
            ids.append(pid)
            self.save_album(slug)
            click.echo(f"Added {pid} {photo['filename']}")
        else:
            click.echo(f"Already in album: {pid}")

    def remove(self, ids, slugs, *, dry_run, yes):
        unused = []
        for pid in ids:
            refs = {s for s, a in self.albums.items() if pid in a["photos"]}
            remaining = refs - slugs
            click.echo(
                f"{pid} {self.photos[pid]['filename']} remove from {', '.join(sorted(refs & slugs))}"
            )
            if remaining:
                click.echo(f"  Keep in {', '.join(sorted(remaining))}")
            else:
                unused.append(pid)
                click.echo("  Remove metadata and queue 3 objects for pruning")
        if dry_run:
            return
        if not yes:
            click.confirm("Remove these photos?", abort=True)
        for slug in slugs:
            album = self.album(slug)
            if not set(ids).intersection(album["photos"]):
                continue
            album["photos"] = [pid for pid in album["photos"] if pid not in ids]
            if album.get("cover") in ids:
                album.pop("cover")
            self.save_album(slug)
        for pid in unused:
            photo = self.photos[pid]
            self.pending[pid] = {
                "token": uuid4().hex,
                "sha256": photo["sha256"],
                "format": photo["original"]["format"],
            }
        write(self.queue, self.pending)
        paths = [self.content / "photos" / f"{pid}.json" for pid in unused]
        if paths and shutil.which("trash"):
            subprocess.run(["trash", *paths], check=True)
        else:
            for path in paths:
                path.unlink()

    def errors(self):
        referenced = set()
        for slug, album in self.albums.items():
            ids = album["photos"]
            referenced.update(ids)
            if not SLUG.fullmatch(slug) or album.get("sort", "manual") not in SORTS:
                yield f"{slug}: invalid slug or sort"
            if not album["title"].strip():
                yield f"{slug}: empty title"
            if len(set(ids)) != len(ids):
                yield f"{slug}: repeated photo"
            if "cover" in album and album["cover"] not in ids:
                yield f"{slug}: invalid cover"
            for pid in set(ids) - self.photos.keys():
                yield f"{slug}: missing photo {pid}"
        seen = set()
        for pid, photo in self.photos.items():
            digest = photo["sha256"]
            if (
                photo["id"] != pid
                or not PHOTO_ID.fullmatch(pid)
                or not re.fullmatch("[a-f0-9]{64}", digest)
                or not digest.startswith(pid)
                or digest in seen
            ):
                yield f"{pid}: invalid or duplicate identity"
            seen.add(digest)
            for variant in ("original", "thumbnail", "preview"):
                image = photo[variant]
                formats = (
                    ("jpeg", "png", "webp") if variant == "original" else ("webp",)
                )
                if image["format"] not in formats or any(
                    image[k] <= 0 for k in ("width", "height", "bytes")
                ):
                    yield f"{pid}: invalid {variant}"
            if pid not in referenced:
                yield f"{pid}: no album references"
        for pid, entry in self.pending.items():
            if (
                not PHOTO_ID.fullmatch(pid)
                or pid in self.photos
                or pid in referenced
                or not re.fullmatch("[a-f0-9]{64}", entry["sha256"])
                or not entry["sha256"].startswith(pid)
                or not re.fullmatch("[a-f0-9]{32}", entry["token"])
                or entry["format"] not in ("jpeg", "png", "webp")
            ):
                yield f"{pid}: invalid or still referenced deletion"
