import hashlib
import json
from io import BytesIO
from threading import Barrier, Event, Lock
from xml.etree import ElementTree

import boto3
import piexif
import pytest
from click.testing import CliRunner
from moto import mock_aws
from PIL import Image, ImageCms

from photos import catalog, cli, credit, images, storage


@pytest.fixture
def run(tmp_path, monkeypatch):
    project = tmp_path / "photos-cli"
    project.mkdir()
    (project / "pending.json").write_text("{}")
    monkeypatch.setattr(catalog, "PROJECT", project)
    monkeypatch.setattr(catalog.shutil, "which", lambda name: None)
    runner = CliRunner()

    def invoke(*args, failure=False):
        result = runner.invoke(cli.main, list(map(str, args)))
        assert result.exit_code == int(failure), (result.output, result.exception)
        return result.output

    invoke("create", "gardens", "--title", "Gardens")
    return invoke


@pytest.fixture
def s3(monkeypatch):
    with mock_aws():
        client = boto3.client("s3", region_name="us-east-1")
        client.create_bucket(Bucket="photos")

        def connect(self):
            self.client = client
            self.bucket = "photos"

        monkeypatch.setattr(storage.Storage, "__init__", connect)
        yield client


def make_photo(path, color="teal"):
    image = Image.new("RGB", (2500, 1200), color)
    exif = piexif.dump(
        {
            "0th": {274: 6, 272: b"Camera"},
            "Exif": {
                36867: b"2025:12:01 13:44:30",
                42033: b"SECRET-BODY",
                42037: b"SECRET-LENS",
            },
            "GPS": {1: b"N", 2: ((40, 1), (12, 1), (24, 1))},
        }
    )
    image.save(path, exif=exif)
    return path


def objects(s3):
    return [o["Key"] for o in s3.list_objects_v2(Bucket="photos").get("Contents", [])]


def test_private_metadata_and_sizes(run, tmp_path, s3):
    path = make_photo(tmp_path / "orchid.jpg")
    before = path.read_bytes()
    output = run("add", "gardens", path)
    assert path.read_bytes() == before
    (photo,) = catalog.Catalog().photos.values()
    assert photo["caption"] == ""
    assert "filename" not in photo
    assert path.name not in output + json.dumps(photo) + run("list", "gardens")
    assert photo["takenAt"].startswith("2025-12-01T13:44:30")
    assert photo["exif"] == {"camera": "Camera"}
    assert "SECRET" not in json.dumps(photo)
    assert len(objects(s3)) == 3
    for variant, size in (("original", 2500), ("thumbnail", 480), ("preview", 2400)):
        assert photo[variant]["height"] == size
        assert photo[variant]["width"] == round(size * 1200 / 2500)
        key = next(k for k in objects(s3) if variant in k)
        body = s3.get_object(Bucket="photos", Key=key)["Body"].read()
        assert b"SECRET" not in body and b"GPS" not in body
        with Image.open(BytesIO(body)) as output:
            tags = dict(output.getexif())
            orientation = tags.pop(274, None)
            assert orientation == (6 if variant == "original" else None)
            assert tags == credit.EXIF
            assert output.info["xmp"] == credit.XMP
            if variant == "original":
                assert output.tobytes() == Image.open(path).tobytes()
    assert "alt" not in photo
    for args in [(), ("--local",)]:
        assert run("verify", *args) == "Verified 1 photos, 0 pending deletions\n"


def test_credit_replaces_source_author_and_keeps_color_profile(tmp_path):
    source = tmp_path / "source.jpg"
    exif = piexif.dump({"0th": {315: b"Someone Else", 33432: b"Someone Else"}})
    profile = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    Image.new("RGB", (12, 9), "teal").save(
        source, exif=exif, xmp=b"Someone Else", icc_profile=profile
    )
    output = tmp_path / "output"
    output.mkdir()
    _, files = images.generate(source, output, None)
    assert files.keys() == {"original", "thumbnail", "preview"}
    for path in files.values():
        assert b"Someone Else" not in path.read_bytes()
        with Image.open(path) as image:
            assert dict(image.getexif()) == credit.EXIF
            assert image.info["xmp"] == credit.XMP
    with Image.open(files["original"]) as image:
        assert image.info["icc_profile"] == profile


@pytest.mark.parametrize("args", [(), ("--dry-run",)])
def test_import_warns_about_other_formats_and_keeps_jpegs(run, tmp_path, s3, args):
    folder = tmp_path / "mixed"
    folder.mkdir()
    make_photo(folder / "keep.jpg")
    Image.new("RGB", (12, 9)).save(folder / "graphic.png")
    Image.new("RGB", (12, 9)).save(folder / "disguised.jpg", format="PNG")
    output = run("add", "gardens", folder, *args)
    assert "skipped graphic.png, not a JPEG" in output
    assert "skipped disguised.jpg, not a JPEG" in output
    assert "keep.jpg" not in output
    assert len(catalog.Catalog().photos) == (0 if args else 1)
    only_png = run("add", "gardens", folder / "graphic.png", *args, failure=True)
    assert "No JPEG photos to import" in only_png


def test_xmp_names_the_fields_google_reads():
    root = ElementTree.fromstring(credit.XMP)
    attributes = {k.split("}")[1]: v for e in root.iter() for k, v in e.items()}
    assert root.find(".//{*}creator//{*}li").text == "Jeremy Keeler"
    assert root.find(".//{*}rights//{*}li").text.startswith("Copyright Jeremy Keeler")
    assert attributes["Credit"] == "Jeremy Keeler"
    assert attributes["WebStatement"] == credit.LICENSE_URL
    assert root.find(".//{*}LicensorURL").text == "https://keeler.dev/photos/license"


def test_strict_verify_requires_captions_and_still_checks_storage(run, tmp_path, s3):
    for color in ("red", "blue", "green"):
        path = tmp_path / f"{color}.jpg"
        Image.new("RGB", (12, 9), color).save(path)
        run("add", "gardens", path)
    db = catalog.Catalog()
    missing, blank, empty = db.album("gardens")["photos"]
    del db.photos[missing]["caption"]
    db.photos[blank]["caption"] = "  "
    for pid, photo in db.photos.items():
        catalog.write(db.content / "photos" / f"{pid}.json", photo)

    assert "Warning" not in run("verify")
    assert "Verified 3 photos" in run("verify", "--local")
    report = run("verify", "--strict", "--local", failure=True)
    for pid in (missing, blank, empty):
        assert f"{pid}: missing caption" in report

    for pid, photo in db.photos.items():
        photo["caption"] = "Pink tulips"
        catalog.write(db.content / "photos" / f"{pid}.json", photo)
    assert "Verified 3 photos" in run("verify", "--strict")
    s3.delete_object(Bucket="photos", Key=objects(s3)[0])
    assert "Missing photos/" in run("verify", "--strict", failure=True)
    assert "Verified 3 photos" in run("verify", "--strict", "--local")


def test_manual_import_and_membership(run, tmp_path, s3):
    album = tmp_path / "trip"
    album.mkdir()
    make_photo(album / "IMG10.jpg")
    make_photo(album / "IMG2.jpg", "red")
    run("add", "gardens", album, "--dry-run")
    assert objects(s3) == []
    run("add", "gardens", album)
    run("add", "gardens", album)
    assert len(objects(s3)) == 6
    db = catalog.Catalog()
    a, b = db.albums["gardens"]["photos"]
    assert a < b
    db.albums["gardens"]["cover"] = b
    db.save_album("gardens")
    assert db.albums["gardens"]["sort"] == "manual"
    run("create", "favorites", "--title", "Favorites")
    run("add", "favorites", "--id", a)
    assert "2 unique" in run("list")
    assert a in run("list", "favorites")
    run("remove", "gardens", a, "unknown", "-y", failure=True)
    run("remove", "gardens", a, b, "--dry-run")
    assert catalog.Catalog().album("gardens")["photos"] == [a, b]
    run("remove", "gardens", a, b[:8], "-y")
    db = catalog.Catalog()
    assert set(db.pending) == {b} and set(db.photos) == {a}
    assert "cover" not in db.album("gardens")
    assert len(objects(s3)) == 6
    run("add", "gardens", album)
    assert not catalog.Catalog().pending
    run("delete", a, b, "-y")
    assert set(catalog.Catalog().pending) == {a, b}
    assert not catalog.Catalog().photos


def test_prune_fails_closed_and_retries(run, tmp_path, s3, monkeypatch):
    run("add", "gardens", make_photo(tmp_path / "one.jpg"))
    run("delete", *catalog.Catalog().photos, "-y")
    (pid,) = catalog.Catalog().pending
    monkeypatch.setattr(cli, "deployed_removals", lambda: {pid: "stale"})
    assert "not confirmed" in run("prune", "-y", failure=True)
    monkeypatch.setattr(
        cli, "deployed_removals", lambda: {pid: catalog.Catalog().pending[pid]["token"]}
    )
    run("prune", "--dry-run")
    run("prune", failure=True)
    assert len(objects(s3)) == 3
    with monkeypatch.context() as patch:
        delete = s3.delete_object

        def fail_second(**kwargs):
            if "thumbnail" in kwargs["Key"]:
                raise OSError("disconnected")
            delete(**kwargs)

        patch.setattr(s3, "delete_object", fail_second)
        run("prune", "-y", failure=True)
    assert len(objects(s3)) == 2 and catalog.Catalog().pending
    run("prune", "-y")
    assert objects(s3) == [] and not catalog.Catalog().pending


def test_reject_names_and_verify(run, tmp_path, s3):
    path = tmp_path / "one.jpg"
    for color in ("red", "green"):
        Image.new("RGB", (12, 9), color).save(path)
        run("add", "gardens", path, "--date", "2022-04-12")
    assert "matched 0" in run("delete", "one.jpg", "-y", failure=True)
    assert len(catalog.Catalog().photos) == 2
    assert "2022-04-12" in run("list", "gardens")
    s3.delete_object(Bucket="photos", Key=objects(s3)[0])
    s3.put_object(Bucket="photos", Key="photos/unexpected", Body=b"orphan")
    report = run("verify", failure=True)
    assert "Missing" in report and "Orphan" in report
    db = catalog.Catalog()
    db.album("gardens").update(cover="bad", photos=["unknown", "unknown"])
    db.save_album("gardens")
    report = run("verify", "--local", failure=True)
    assert (
        "missing photo" in report and "invalid cover" in report and "repeated" in report
    )


def test_failed_upload_never_publishes_metadata(run, tmp_path, s3, monkeypatch):
    def fail(**kwargs):
        raise OSError("offline")

    monkeypatch.setattr(s3, "put_object", fail)
    run("add", "gardens", make_photo(tmp_path / "one.jpg"), failure=True)
    assert (
        not catalog.Catalog().photos
        and not catalog.Catalog().album("gardens")["photos"]
    )


def test_env_and_credentials(run, monkeypatch):
    for key in (
        "R2_ACCOUNT_ID",
        "R2_BUCKET",
        "R2_ACCESS_KEY_ID",
        "R2_SECRET_ACCESS_KEY",
    ):
        monkeypatch.delenv(key, raising=False)
    assert "photos-cli/.env" in run("verify", failure=True)
    (catalog.PROJECT / ".env").write_text(
        "R2_ACCOUNT_ID=test\nR2_ACCESS_KEY_ID=id\nR2_SECRET_ACCESS_KEY=secret\nR2_BUCKET=photos\n"
    )
    store = storage.Storage()
    assert store.bucket == "photos"
    assert store.client.meta.endpoint_url == "https://test.r2.cloudflarestorage.com"


def test_prune_refuses_foreign_object_or_active_id(run, tmp_path, s3, monkeypatch):
    run("add", "gardens", make_photo(tmp_path / "photo.jpg"))
    run("delete", *catalog.Catalog().photos, "-y")
    db = catalog.Catalog()
    (pid,) = db.pending
    monkeypatch.setattr(
        cli, "deployed_removals", lambda: {pid: db.pending[pid]["token"]}
    )
    s3.put_object(Bucket="photos", Key=objects(s3)[-1], Body=b"unknown")
    assert "hash mismatch" in run("prune", "-y", failure=True)
    assert len(objects(s3)) == 3
    db.album("gardens")["photos"] = [pid]
    db.save_album("gardens")
    assert "still referenced" in run("prune", "-y", failure=True)
    assert len(objects(s3)) == 3


def test_receipts_are_read_from_production(monkeypatch):
    def request(req, timeout):
        assert req.full_url.startswith("https://keeler.dev/photos/removed.json?")
        return BytesIO(b'{"id":"token"}')

    monkeypatch.setattr(storage, "urlopen", request)
    assert storage.deployed_removals() == {"id": "token"}


def test_collision_only_extends_the_new_id(run):
    db = catalog.Catalog()
    digest = "a" * 64
    db.photos[digest[:12]] = {"sha256": "a" * 12 + "b" * 52}
    assert db.identify(digest) == digest[:13]
    assert db.identify(digest, {digest[:13]}) == digest[:14]


@pytest.mark.parametrize("workers", [1, 2, 8])
def test_parallel_import_order_and_duplicates(run, tmp_path, s3, monkeypatch, workers):
    paths = []
    for index in range(8):
        path = tmp_path / f"private-{index}.jpg"
        Image.new("RGB", (20, 10), (index * 30, 10, 20)).save(path)
        paths.append(path)
    ids = [hashlib.sha256(p.read_bytes()).hexdigest()[:12] for p in paths]
    barrier = Barrier(workers, timeout=10)
    released = Event()
    lock = Lock()
    completed = []
    upload = storage.Storage.upload

    def synchronized_upload(self, photo, files):
        barrier.wait()
        if workers > 1 and photo["id"] == ids[0]:
            assert released.wait(10)
        upload(self, photo, files)
        with lock:
            completed.append(photo["id"])
        released.set()

    monkeypatch.setattr(storage.Storage, "upload", synchronized_upload)
    args = [] if workers == 8 else ["--workers", str(workers)]
    run("add", "gardens", *paths, paths[0], *args)
    db = catalog.Catalog()
    assert db.album("gardens")["photos"] == ids
    assert sorted(completed) == sorted(ids)
    assert len(objects(s3)) == 24
    if workers > 1:
        assert completed[0] != ids[0]
    db.photos[ids[0]]["caption"] = "Red tulips"
    catalog.write(db.content / "photos" / f"{ids[0]}.json", db.photos[ids[0]])
    run("add", "gardens", paths[0])
    assert "Red tulips" in run("list", "gardens")


def test_partial_failure_saves_successes_and_can_retry(run, tmp_path, s3, monkeypatch):
    paths = [make_photo(tmp_path / f"{color}.jpg", color) for color in ["red", "blue"]]
    ids = [hashlib.sha256(path.read_bytes()).hexdigest()[:12] for path in paths]
    upload = storage.Storage.upload

    def fail_one(self, photo, files):
        if photo["id"] == ids[0]:
            raise OSError("network unavailable")
        upload(self, photo, files)

    with monkeypatch.context() as patch:
        patch.setattr(storage.Storage, "upload", fail_one)
        assert ids[0] in run("add", "gardens", *paths, failure=True)
    assert catalog.Catalog().album("gardens")["photos"] == [ids[1]]
    assert len(objects(s3)) == 3
    run("add", "gardens", *paths)
    assert len(objects(s3)) == 6
    run("verify")


def test_invalid_workers_and_dry_run(run, tmp_path):
    path = make_photo(tmp_path / "private.jpg")
    result = CliRunner().invoke(
        cli.main, ["add", "gardens", str(path), "--workers", "0"]
    )
    assert result.exit_code == 2
    output = run("add", "gardens", path, path, "--dry-run")
    assert "private.jpg" not in output and output.count("Upload") == 1
    assert not catalog.Catalog().photos
