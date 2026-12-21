import subprocess
from datetime import datetime, timezone
from pathlib import Path

import click
import piexif
from PIL import Image, ExifTags

EXTENSIONS = {"jpeg": "jpg", "png": "png", "webp": "webp"}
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
        fmt = image.format.lower()
        if fmt not in EXTENSIONS or getattr(image, "n_frames", 1) != 1:
            raise click.ClickException(f"Expected a single JPEG, PNG or WebP: {source}")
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
        return fmt, info.get(274, 1), data


def generate(source: Path, output: Path, fallback):
    fmt, orientation, data = metadata(source, fallback)
    original = output / f"original.{EXTENSIONS[fmt]}"
    if fmt == "jpeg":
        # Copy compressed pixels and the color profile. Restore only orientation.
        subprocess.run(
            ["jpegtran", "-copy", "icc", "-outfile", original, source], check=True
        )
        if orientation in range(2, 9):
            piexif.insert(piexif.dump({"0th": {274: orientation}}), str(original))
    else:
        subprocess.run(
            [
                "magick",
                source,
                "-auto-orient",
                "-strip",
                "-define",
                "webp:lossless=true",
                original,
            ],
            check=True,
        )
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
