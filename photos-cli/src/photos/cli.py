import hashlib
import subprocess
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory

import click
from botocore.exceptions import BotoCoreError, ClientError

from .catalog import SLUG, SORTS, Catalog, write
from .images import generate
from .storage import Storage, deployed_removals


class PhotoCLI(click.Group):
    def invoke(self, ctx):
        try:
            return super().invoke(ctx)
        except (
            OSError,
            ValueError,
            KeyError,
            subprocess.CalledProcessError,
            BotoCoreError,
            ClientError,
        ) as exc:
            raise click.ClickException(str(exc)) from exc


@click.group(cls=PhotoCLI)
@click.pass_context
def main(ctx):
    """Manage keeler.dev photo albums."""
    catalog = Catalog()
    if ctx.invoked_subcommand != "verify":
        if errors := list(catalog.errors()):
            raise click.ClickException("\n".join(errors))
    ctx.obj = catalog


@main.command()
@click.argument("slug")
@click.option("--title", required=True)
@click.option("--sort", type=click.Choice(SORTS), default="manual", show_default=True)
@click.pass_obj
def create(catalog, slug, title, sort):
    """Create an empty album."""
    if not title.strip() or not SLUG.fullmatch(slug) or slug in catalog.albums:
        raise click.ClickException("Choose a new lowercase, hyphen-separated slug")
    catalog.albums[slug] = {
        "title": title,
        "createdAt": date.today().isoformat(),
        "sort": sort,
        "photos": [],
    }
    catalog.save_album(slug)


def plan_import(catalog, inputs):
    # Reserve IDs before dispatch so duplicates and prefix collisions cannot race.
    plan = {}
    seen = set()
    for value in inputs:
        path = Path(value).resolve()
        paths = (
            [path]
            if path.is_file()
            else [
                p
                for p in path.iterdir()
                if p.is_file()
                and p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp")
            ]
        )
        if not paths:
            raise click.ClickException(f"No photos in {path}")
        batch = {}
        for source in paths:
            with source.open("rb") as stream:
                if stream.read(3) != b"\xff\xd8\xff":
                    click.echo(f"Warning: skipped {source.name}, not a JPEG", err=True)
                    continue
                stream.seek(0)
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            batch[digest] = source
        for digest in sorted(batch):
            if digest in seen:
                continue
            seen.add(digest)
            pid = catalog.identify(digest, plan)
            plan[pid] = (batch[digest], digest)
    if not plan:
        raise click.ClickException("No JPEG photos to import")
    return plan


def upload_photo(storage, pid, path, digest, fallback):
    with TemporaryDirectory() as temp:
        data, files = generate(path, Path(temp), fallback)
        photo = {"id": pid, "sha256": digest, "caption": "", **data}
        storage.upload(photo, files)
        return photo


@main.command()
@click.argument("slug")
@click.argument("inputs", nargs=-1, required=True)
@click.option(
    "--id",
    "existing",
    is_flag=True,
    help="Link existing IDs instead of importing files.",
)
@click.option(
    "--date",
    "fallback",
    type=click.DateTime(formats=["%Y-%m-%d"]),
    help="Fallback capture date.",
)
@click.option("--dry-run", is_flag=True)
@click.option(
    "--workers",
    type=click.IntRange(min=1),
    default=8,
    show_default=True,
    help="Maximum number of photos to process and upload at once.",
)
@click.pass_obj
def add(catalog, slug, inputs, existing, fallback, dry_run, workers):
    """Append JPEG files, directories or existing photos to an album."""
    catalog.album(slug)
    if existing:
        for pid in catalog.select(inputs, catalog.photos):
            if dry_run:
                click.echo(f"Link {pid}")
            else:
                catalog.attach(slug, catalog.photos[pid])
        return
    plan = plan_import(catalog, inputs)
    if dry_run:
        for pid in plan:
            action = "Reuse" if pid in catalog.photos else "Upload"
            click.echo(f"{action} {pid}")
        return

    fallback_date = fallback.date().isoformat() if fallback else None
    storage = Storage() if plan.keys() - catalog.photos.keys() else None
    failures = []
    with ThreadPoolExecutor(max_workers=workers) as pool:
        uploads = {
            pid: pool.submit(upload_photo, storage, pid, path, digest, fallback_date)
            for pid, (path, digest) in plan.items()
            if pid not in catalog.photos
        }
        # Only this thread writes the catalog, in input order.
        for pid in plan:
            try:
                photo = uploads[pid].result() if pid in uploads else catalog.photos[pid]
            except (
                OSError,
                ValueError,
                subprocess.CalledProcessError,
                BotoCoreError,
                ClientError,
                click.ClickException,
            ) as exc:
                failures.append(f"{pid}: {exc}")
                continue
            catalog.attach(slug, photo)
    if failures:
        raise click.ClickException("\n".join(failures))


@main.command("list")
@click.argument("slug", required=False)
@click.pass_obj
def listing(catalog, slug):
    """List albums or their photos in metadata order."""
    if slug:
        for pid in catalog.album(slug)["photos"]:
            photo = catalog.photos[pid]
            click.echo(
                f"{pid}  {photo.get('takenAt','-')}  {photo['original']['bytes']:,} bytes  {photo.get('caption','')}".rstrip()
            )
        return
    for name, album in catalog.albums.items():
        click.echo(f"{name}  {len(album['photos'])} photos")
    total = sum(
        photo[k]["bytes"]
        for photo in catalog.photos.values()
        for k in ("original", "preview", "thumbnail")
    )
    click.echo(f"{len(catalog.photos)} unique photos, {total:,} bytes")


@main.command()
@click.argument("slug")
@click.argument("selectors", nargs=-1, required=True)
@click.option("--dry-run", is_flag=True)
@click.option("--yes", "-y", is_flag=True)
@click.pass_obj
def remove(catalog, slug, selectors, dry_run, yes):
    """Unlink photo IDs or unique hash prefixes from one album."""
    ids = catalog.select(selectors, catalog.album(slug)["photos"])
    catalog.remove(ids, {slug}, dry_run=dry_run, yes=yes)


@main.command()
@click.argument("selectors", nargs=-1, required=True)
@click.option("--dry-run", is_flag=True)
@click.option("--yes", "-y", is_flag=True)
@click.pass_obj
def delete(catalog, selectors, dry_run, yes):
    """Remove photos from every album and queue their files for pruning."""
    ids = catalog.select(selectors, catalog.photos)
    catalog.remove(ids, set(catalog.albums), dry_run=dry_run, yes=yes)


@main.command()
@click.option("--local", is_flag=True, help="Skip R2 inventory.")
@click.option(
    "--strict", is_flag=True, help="Require a nonblank caption for every photo."
)
@click.pass_obj
def verify(catalog, local, strict):
    """Check metadata and R2 without changing anything."""
    errors = list(catalog.errors())
    if not local and not errors:
        errors.extend(Storage().errors(catalog))
    if strict:
        for pid, photo in catalog.photos.items():
            caption = photo.get("caption")
            if not isinstance(caption, str) or not caption.strip():
                errors.append(f"{pid}: missing caption")
    if errors:
        raise click.ClickException("\n".join(errors))
    click.echo(
        f"Verified {len(catalog.photos)} photos, {len(catalog.pending)} pending deletions"
    )


@main.command()
@click.option("--dry-run", is_flag=True)
@click.option("--yes", "-y", is_flag=True)
@click.pass_obj
def prune(catalog, dry_run, yes):
    """Delete queued objects only after production acknowledges removal."""
    if not catalog.pending:
        click.echo("No pending deletions")
        return
    receipts = deployed_removals()
    for pid, entry in catalog.pending.items():
        if receipts.get(pid) != entry["token"]:
            raise click.ClickException(f"Production has not confirmed removal of {pid}")
        click.echo(f"Prune {pid} (3 objects)")
    if dry_run:
        return
    if not yes:
        click.confirm("Permanently delete these objects from R2?", abort=True)
    storage = Storage()
    for pid, entry in list(catalog.pending.items()):
        storage.delete(pid, entry)
        del catalog.pending[pid]
        write(catalog.queue, catalog.pending)
