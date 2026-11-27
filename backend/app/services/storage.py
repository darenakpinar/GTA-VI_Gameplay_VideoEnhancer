"""Private object storage behind one small interface.

The API and the worker only ever exchange *storage keys*. Neither assumes the
other can see its filesystem: a worker fetches its input with ``fetch_to`` and
publishes its output with ``put_file``. With ``LocalStorage`` both happen to
be the same disk; with ``S3Storage`` the worker can be on another machine
(the planned GPU hosts) and nothing else changes.

Keys are opaque, random and server-generated. They carry no owner id, job id
or file name, and they are validated against a strict pattern before use.
"""

from __future__ import annotations

import os
import re
import secrets
import shutil
import time
from abc import ABC, abstractmethod
from collections.abc import Iterator
from pathlib import Path

from app.core.config import Settings
from app.processing.probe import CONTAINERS

CHUNK_SIZE = 256 * 1024
#: Originals keep their sniffed container; processed outputs are always MP4.
_KEY_PATTERN = re.compile(
    r"^(?:originals/[0-9a-f]{2}/[0-9a-f]{32}\.(?:mp4|mov|mkv|webm|ts)|processed/[0-9a-f]{2}/[0-9a-f]{32}\.mp4)$"
)


class StorageError(Exception):
    """A storage operation failed. Usually transient (I/O, network)."""


class ObjectNotFound(StorageError):
    pass


def new_storage_key(kind: str, extension: str = "mp4") -> str:
    """``originals/ab/<32 hex>.<ext>`` or ``processed/ab/<32 hex>.mp4``.

    The extension is the container sniffed at upload, never the client's file name.
    """
    prefix = {"original": "originals", "processed": "processed"}[kind]
    if extension not in CONTAINERS or (kind == "processed" and extension != "mp4"):
        raise ValueError("unsupported container for this kind of asset")
    token = secrets.token_hex(16)
    return f"{prefix}/{token[:2]}/{token}.{extension}"


def key_extension(key: str) -> str:
    return validate_key(key).rsplit(".", 1)[1]


def key_demuxer(key: str) -> str:
    """The FFmpeg demuxer recorded for a stored object (its container kind)."""
    return CONTAINERS[key_extension(key)][0]


def key_content_type(key: str) -> str:
    return CONTAINERS[key_extension(key)][1]


def validate_key(key: str) -> str:
    if not _KEY_PATTERN.fullmatch(key):
        raise StorageError("invalid storage key")
    return key


class Storage(ABC):
    backend: str

    @abstractmethod
    def put_file(self, key: str, source: Path) -> None:
        """Store the local file ``source`` under ``key``. ``source`` may be consumed (moved)."""

    @abstractmethod
    def fetch_to(self, key: str, destination: Path) -> None:
        """Copy the object to a local path the caller owns."""

    @abstractmethod
    def open_range(self, key: str, start: int, end: int) -> Iterator[bytes]:
        """Yield bytes ``start``..``end`` inclusive."""

    @abstractmethod
    def size(self, key: str) -> int: ...

    @abstractmethod
    def delete(self, key: str) -> None:
        """Remove the object. Deleting a missing object is not an error."""

    @abstractmethod
    def iter_keys(self) -> Iterator[tuple[str, float]]:
        """Every stored key with its last-modified time (epoch seconds)."""

    @abstractmethod
    def check(self) -> None:
        """Raise StorageError if the store is not usable."""

    def exists(self, key: str) -> bool:
        try:
            self.size(key)
            return True
        except ObjectNotFound:
            return False


class LocalStorage(Storage):
    """Files under a private directory that no web server exposes."""

    backend = "local"

    def __init__(self, root: Path) -> None:
        self.root = Path(root).resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def _path(self, key: str) -> Path:
        path = (self.root / validate_key(key)).resolve()
        # Belt and braces on top of the key pattern: never leave the root.
        if not path.is_relative_to(self.root):
            raise StorageError("invalid storage key")
        return path

    def put_file(self, key: str, source: Path) -> None:
        destination = self._path(key)
        try:
            destination.parent.mkdir(parents=True, exist_ok=True)
            # Write beside the destination, then rename: readers never see a partial file.
            partial = destination.with_suffix(f".{secrets.token_hex(4)}.part")
            try:
                os.replace(source, partial)  # Same filesystem: no copy.
            except OSError:
                shutil.copyfile(source, partial)
            with open(partial, "rb") as handle:
                os.fsync(handle.fileno())
            os.replace(partial, destination)
        except OSError as exc:
            raise StorageError("could not store object") from exc

    def fetch_to(self, key: str, destination: Path) -> None:
        source = self._path(key)
        if not source.is_file():
            raise ObjectNotFound(key)
        try:
            shutil.copyfile(source, destination)
        except OSError as exc:
            raise StorageError("could not read object") from exc

    def open_range(self, key: str, start: int, end: int) -> Iterator[bytes]:
        path = self._path(key)
        if not path.is_file():
            raise ObjectNotFound(key)

        def _read() -> Iterator[bytes]:
            remaining = end - start + 1
            with open(path, "rb") as handle:
                handle.seek(start)
                while remaining > 0:
                    chunk = handle.read(min(CHUNK_SIZE, remaining))
                    if not chunk:
                        break
                    remaining -= len(chunk)
                    yield chunk

        return _read()

    def size(self, key: str) -> int:
        path = self._path(key)
        try:
            return path.stat().st_size
        except FileNotFoundError as exc:
            raise ObjectNotFound(key) from exc

    def delete(self, key: str) -> None:
        try:
            self._path(key).unlink(missing_ok=True)
        except OSError as exc:
            raise StorageError("could not delete object") from exc

    def iter_keys(self) -> Iterator[tuple[str, float]]:
        for prefix in ("originals", "processed"):
            base = self.root / prefix
            if not base.is_dir():
                continue
            for path in base.rglob("*.*"):
                key = path.relative_to(self.root).as_posix()
                if _KEY_PATTERN.fullmatch(key):
                    yield key, path.stat().st_mtime

    def check(self) -> None:
        if not os.access(self.root, os.R_OK | os.W_OK | os.X_OK):
            raise StorageError("storage directory is not writable")

    def sweep_partials(self, older_than_seconds: float) -> int:
        """Remove leftover ``.part`` files from interrupted writes."""
        removed = 0
        cutoff = time.time() - older_than_seconds
        for path in self.root.rglob("*.part"):
            try:
                if path.stat().st_mtime < cutoff:
                    path.unlink()
                    removed += 1
            except OSError:
                continue
        return removed


class S3Storage(Storage):
    """Any S3-compatible bucket (AWS S3, Cloudflare R2, MinIO, ...).

    The bucket must be private. Objects are only reachable through the API,
    which checks ownership before streaming them.
    """

    backend = "s3"

    def __init__(
        self,
        bucket: str,
        *,
        endpoint_url: str | None = None,
        region: str | None = None,
        access_key_id: str | None = None,
        secret_access_key: str | None = None,
        prefix: str = "",
    ) -> None:
        try:
            import boto3
            from botocore.config import Config
            from botocore.exceptions import BotoCoreError, ClientError
        except ImportError as exc:  # pragma: no cover - depends on optional install
            raise StorageError("boto3 is required for S3 storage: pip install -r requirements-s3.txt") from exc

        self._errors = (BotoCoreError, ClientError)
        self._client_error = ClientError
        self.bucket = bucket
        self.prefix = prefix.strip("/")
        self.client = boto3.client(
            "s3",
            endpoint_url=endpoint_url,
            region_name=region,
            aws_access_key_id=access_key_id,
            aws_secret_access_key=secret_access_key,
            config=Config(retries={"max_attempts": 3, "mode": "standard"}, signature_version="s3v4"),
        )

    def _name(self, key: str) -> str:
        validate_key(key)
        return f"{self.prefix}/{key}" if self.prefix else key

    def _is_missing(self, exc: Exception) -> bool:
        if isinstance(exc, self._client_error):
            return exc.response.get("Error", {}).get("Code") in {"404", "NoSuchKey", "NotFound"}
        return False

    def put_file(self, key: str, source: Path) -> None:
        try:
            self.client.upload_file(str(source), self.bucket, self._name(key), ExtraArgs={"ContentType": key_content_type(key)})
        except self._errors as exc:
            raise StorageError("could not store object") from exc

    def fetch_to(self, key: str, destination: Path) -> None:
        try:
            self.client.download_file(self.bucket, self._name(key), str(destination))
        except self._errors as exc:
            if self._is_missing(exc):
                raise ObjectNotFound(key) from exc
            raise StorageError("could not read object") from exc

    def open_range(self, key: str, start: int, end: int) -> Iterator[bytes]:
        try:
            response = self.client.get_object(Bucket=self.bucket, Key=self._name(key), Range=f"bytes={start}-{end}")
        except self._errors as exc:
            if self._is_missing(exc):
                raise ObjectNotFound(key) from exc
            raise StorageError("could not read object") from exc
        return response["Body"].iter_chunks(CHUNK_SIZE)

    def size(self, key: str) -> int:
        try:
            return int(self.client.head_object(Bucket=self.bucket, Key=self._name(key))["ContentLength"])
        except self._errors as exc:
            if self._is_missing(exc):
                raise ObjectNotFound(key) from exc
            raise StorageError("could not read object") from exc

    def delete(self, key: str) -> None:
        try:
            self.client.delete_object(Bucket=self.bucket, Key=self._name(key))
        except self._errors as exc:
            raise StorageError("could not delete object") from exc

    def iter_keys(self) -> Iterator[tuple[str, float]]:
        base = f"{self.prefix}/" if self.prefix else ""
        paginator = self.client.get_paginator("list_objects_v2")
        try:
            for page in paginator.paginate(Bucket=self.bucket, Prefix=base):
                for item in page.get("Contents", []):
                    key = item["Key"][len(base) :]
                    if _KEY_PATTERN.fullmatch(key):
                        yield key, item["LastModified"].timestamp()
        except self._errors as exc:
            raise StorageError("could not list objects") from exc

    def check(self) -> None:
        try:
            self.client.head_bucket(Bucket=self.bucket)
        except self._errors as exc:
            raise StorageError("bucket is not reachable") from exc


def build_storage(settings: Settings) -> Storage:
    if settings.storage_backend == "s3":
        assert settings.s3_bucket is not None
        return S3Storage(
            settings.s3_bucket,
            endpoint_url=settings.s3_endpoint_url,
            region=settings.s3_region,
            access_key_id=settings.s3_access_key_id,
            secret_access_key=settings.s3_secret_access_key,
            prefix=settings.s3_prefix,
        )
    return LocalStorage(settings.storage_root)
