import hashlib
import subprocess
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory

import click
from botocore.exceptions import BotoCoreError, ClientError

from .catalog import SLUG, SORTS, Catalog, natural, write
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


def sources(paths):
    for path in paths:
        if path.is_file():
            yield path
            continue
        children = [
            p
            for p in path.iterdir()
            if p.is_file() and p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp")
        ]
        if not children:
            raise click.ClickException(f"No photos in {path}")
        yield from sorted(children, key=lambda p: (natural(p.name), p.name))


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
@click.pass_obj
def add(catalog, slug, inputs, existing, fallback, dry_run):
    """Append files, directories or existing photos to an album."""
    catalog.album(slug)
    if existing:
        for pid in catalog.select(inputs, catalog.photos):
            if dry_run:
                click.echo(f"Link {pid}")
            else:
                catalog.attach(slug, catalog.photos[pid])
        return
    storage = None
    for path in sources([Path(p).resolve() for p in inputs]):
        with path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        pid = catalog.identify(digest)
        if dry_run:
            action = "Reuse" if pid in catalog.photos else "Upload"
            click.echo(f"{action} {pid} {path.name}")
            continue
        if pid in catalog.photos:
            catalog.attach(slug, catalog.photos[pid])
            continue
        storage = storage or Storage()
        with TemporaryDirectory() as temp:
            data, files = generate(
                path, Path(temp), fallback.date().isoformat() if fallback else None
            )
            photo = {"id": pid, "filename": path.name, "sha256": digest, **data}
            storage.upload(photo, files)
            catalog.attach(slug, photo)


@main.command("list")
@click.argument("slug", required=False)
@click.pass_obj
def listing(catalog, slug):
    """List albums or their photos in metadata order."""
    if slug:
        for pid in catalog.album(slug)["photos"]:
            photo = catalog.photos[pid]
            click.echo(
                f"{pid}  {photo['filename']}  {photo.get('takenAt','-')}  {photo['original']['bytes']:,} bytes"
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
    """Unlink filenames or hash prefixes from one album."""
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
@click.pass_obj
def verify(catalog, local):
    """Check metadata and R2 without changing anything."""
    errors = list(catalog.errors())
    for pid, photo in catalog.photos.items():
        if not photo.get("alt", "").strip():
            click.echo(f"Warning: missing alt text for {pid}")
    if not local and not errors:
        errors.extend(Storage().errors(catalog))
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
