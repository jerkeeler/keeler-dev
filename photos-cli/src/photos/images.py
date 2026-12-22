import subprocess
from datetime import datetime, timezone
from pathlib import Path

import click
from PIL import Image, ExifTags

from .credit import credit_jpeg, save_carrier

SIZES = {"thumbnail": 480, "preview": 2400}


def capture_time(exif, fallback):
    value = exif.get(36867)
    if not value:
        return fallback
    try:
        taken = datetime.strptime(value, "%Y:%m:%d %H:%M:%S")
        offset = exif.get(36881, "+00:00")
        return datetime.fromisoformat(taken.isoformat() + offset).isoformat()
    except ValueError:
        return fallback


def metadata(source, fallback):
    with Image.open(source) as image:
        if image.format != "JPEG":
            raise click.ClickException(f"Expected a single-frame JPEG: {source}")
        info = image.getexif()
        exif = info.get_ifd(ExifTags.IFD.Exif)
        settings = {
            "camera": info.get(272),
            "lens": exif.get(42036),
            "iso": exif.get(34855),
            "focalLength": exif.get(37386),
            "aperture": exif.get(33437),
            "shutterSpeed": exif.get(33434),
        }
        data = {"exif": {k: str(v) for k, v in settings.items() if v}}
        taken = capture_time(exif, fallback)
        if taken:
            data["takenAt"] = taken
        return info.get(274, 1), data


def generate(source: Path, output: Path, fallback):
    orientation, data = metadata(source, fallback)
    carrier = output / "credit.jpg"
    save_carrier(carrier)
    original = output / "original.jpg"
    # Copy compressed pixels and the color profile. Restore only orientation and add the credit.
    subprocess.run(
        ["jpegtran", "-copy", "icc", "-outfile", original, source], check=True
    )
    credit_jpeg(original, orientation)
    files = {"original": original}
    for variant, size in SIZES.items():
        target = output / f"{variant}.webp"
        subprocess.run(
            [
                "magick",
                original,
                "-auto-orient",
                "-resize",
                f"{size}x{size}>",
                "-strip",
                "-profile",
                carrier,
                "-quality",
                "85",
                target,
            ],
            check=True,
        )
        files[variant] = target
    for variant, path in files.items():
        with Image.open(path) as image:
            width, height = image.size
            if image.getexif().get(274) in (5, 6, 7, 8):
                width, height = height, width
            data[variant] = {
                "width": width,
                "height": height,
                "bytes": path.stat().st_size,
                "format": image.format.lower(),
            }
    data["uploadedAt"] = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
    return data, files
