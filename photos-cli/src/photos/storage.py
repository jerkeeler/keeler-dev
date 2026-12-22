import json
import os
from urllib.request import Request, urlopen
from uuid import uuid4

import boto3
import click
from botocore.config import Config
from botocore.exceptions import ClientError
from dotenv import load_dotenv

from . import catalog

EXTENSIONS = {"jpeg": "jpg", "png": "png", "webp": "webp"}


def keys(pid, fmt):
    return {
        "original": f"photos/{pid}/original.{EXTENSIONS[fmt]}",
        "thumbnail": f"photos/{pid}/thumbnail.webp",
        "preview": f"photos/{pid}/preview.webp",
    }


def deployed_removals():
    request = Request(
        f"https://keeler.dev/photos/removed.json?check={uuid4().hex}",
        headers={"Cache-Control": "no-cache"},
    )
    with urlopen(request, timeout=15) as response:
        receipts = json.load(response)
    if not isinstance(receipts, dict):
        raise click.ClickException("Invalid production removal receipts")
    return receipts


class Storage:
    def __init__(self):
        load_dotenv(catalog.PROJECT / ".env")
        names = [
            "R2_ACCOUNT_ID",
            "R2_ACCESS_KEY_ID",
            "R2_SECRET_ACCESS_KEY",
            "R2_BUCKET",
        ]
        if missing := [n for n in names if not os.getenv(n)]:
            raise click.ClickException(f"Set {', '.join(missing)} in photos-cli/.env")
        self.bucket = os.environ["R2_BUCKET"]
        self.client = boto3.client(
            "s3",
            endpoint_url=f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
            aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
            aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
            region_name="auto",
            config=Config(request_checksum_calculation="when_required"),
        )

    def check_identity(self, paths, digest):
        # A stale checkout must not replace or delete a different photo.
        for key in paths:
            try:
                obj = self.client.head_object(Bucket=self.bucket, Key=key)
            except ClientError as exc:
                if exc.response["ResponseMetadata"]["HTTPStatusCode"] == 404:
                    continue
                raise
            if obj["Metadata"].get("sha256") != digest:
                raise click.ClickException(f"Source hash mismatch for {key}")

    def upload(self, photo, files):
        paths = keys(photo["id"], photo["original"]["format"])
        self.check_identity(paths.values(), photo["sha256"])
        for variant, path in files.items():
            with path.open("rb") as stream:
                self.client.put_object(
                    Bucket=self.bucket,
                    Key=paths[variant],
                    Body=stream,
                    ContentType=f"image/{photo[variant]['format']}",
                    CacheControl="public, max-age=31536000, immutable",
                    Metadata={"sha256": photo["sha256"]},
                )

    def errors(self, catalog):
        pages = self.client.get_paginator("list_objects_v2").paginate(
            Bucket=self.bucket, Prefix="photos/"
        )
        actual = {
            obj["Key"]: obj["Size"]
            for page in pages
            for obj in page.get("Contents", [])
        }
        for pid, photo in catalog.photos.items():
            for variant, key in keys(pid, photo["original"]["format"]).items():
                size = actual.pop(key, None)
                if size is None:
                    yield f"Missing {key}"
                elif size != photo[variant]["bytes"]:
                    yield f"Size mismatch {key}"
        for pid, entry in catalog.pending.items():
            for key in keys(pid, entry["format"]).values():
                actual.pop(key, None)
        for key in sorted(actual):
            yield f"Orphan {key}"

    def delete(self, pid, entry):
        paths = keys(pid, entry["format"]).values()
        self.check_identity(paths, entry["sha256"])
        for key in paths:
            self.client.delete_object(Bucket=self.bucket, Key=key)
