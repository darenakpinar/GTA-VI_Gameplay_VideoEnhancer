"""Receive a multipart upload straight to disk, enforcing limits as bytes arrive.

Starlette's built-in form parser reads the whole body before a handler runs,
which would let a client make the server spool an arbitrarily large file
before any size check. This reader parses the stream itself:

* at most ``max_bytes`` of file content is ever written; the upload is
  refused the moment it goes over;
* the first bytes must look like MP4/MOV, Matroska/WebM or MPEG-TS, so other
  content is refused early; the sniffed container fixes the demuxer used for
  every later read of the file;
* memory use is one network chunk, whatever the file size;
* the destination name is generated here, never taken from the client.
"""

from __future__ import annotations

import hashlib
import secrets
from dataclasses import dataclass
from pathlib import Path

from python_multipart import MultipartParser
from python_multipart.exceptions import MultipartParseError
from python_multipart.multipart import parse_options_header
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect, Request

from app.core.errors import ApiError
from app.services.validation import SNIFF_BYTES, SUPPORTED_FORMATS_MESSAGE, sniff_container

FILE_FIELD = "file"
#: Multipart framing and any small extra fields, on top of the file itself.
OVERHEAD_ALLOWANCE = 64 * 1024


@dataclass(frozen=True)
class ReceivedFile:
    path: Path
    client_filename: str | None
    size_bytes: int
    sha256: str
    #: Stored extension from the sniffed bytes (``mp4``, ``mov``, ``mkv``, ``webm``, ``ts``).
    extension: str


class _Reject(Exception):
    def __init__(self, error: ApiError) -> None:
        self.error = error


def unsupported_format() -> ApiError:
    return ApiError(415, "UNSUPPORTED_FORMAT", SUPPORTED_FORMATS_MESSAGE)


def too_large(max_bytes: int) -> ApiError:
    return ApiError(
        413,
        "FILE_TOO_LARGE",
        f"This file is larger than the {max_bytes // (1024 * 1024)} MB limit.",
        details={"maxBytes": max_bytes},
    )


class _Receiver:
    """Multipart callbacks. Collects file bytes for the caller to write."""

    def __init__(self, max_bytes: int) -> None:
        self.max_bytes = max_bytes
        self.pending: list[bytes] = []
        self.hasher = hashlib.sha256()
        self.size = 0
        self.head = b""
        self.sniffed = False
        self.extension: str | None = None
        self.filename: str | None = None
        self.file_seen = False
        self._in_file = False
        self._other_bytes = 0
        self._field = b""
        self._value = b""
        self._headers: dict[bytes, bytes] = {}

    def on_part_begin(self) -> None:
        self._headers = {}
        self._field = self._value = b""
        self._in_file = False

    def on_header_field(self, data: bytes, start: int, end: int) -> None:
        self._field += data[start:end]

    def on_header_value(self, data: bytes, start: int, end: int) -> None:
        self._value += data[start:end]

    def on_header_end(self) -> None:
        self._headers[self._field.lower()] = self._value
        self._field = self._value = b""

    def on_headers_finished(self) -> None:
        _, options = parse_options_header(self._headers.get(b"content-disposition", b""))
        name = options.get(b"name", b"").decode("utf-8", "replace")
        if name == FILE_FIELD and b"filename" in options:
            if self.file_seen:
                raise _Reject(ApiError(400, "INVALID_UPLOAD", "Upload exactly one file."))
            self.file_seen = True
            self._in_file = True
            self.filename = options[b"filename"].decode("utf-8", "replace")

    def on_part_data(self, data: bytes, start: int, end: int) -> None:
        chunk = data[start:end]
        if not self._in_file:
            self._other_bytes += len(chunk)
            if self._other_bytes > OVERHEAD_ALLOWANCE:
                raise _Reject(ApiError(400, "INVALID_UPLOAD", "The upload contains unexpected data."))
            return
        self.size += len(chunk)
        if self.size > self.max_bytes:
            raise _Reject(too_large(self.max_bytes))
        if not self.sniffed:
            self.head += chunk[: SNIFF_BYTES - len(self.head)]
            if len(self.head) >= SNIFF_BYTES:
                self.sniff()
        self.hasher.update(chunk)
        self.pending.append(chunk)

    def on_part_end(self) -> None:
        self._in_file = False

    def sniff(self) -> None:
        """Decide the container from the first bytes. Files shorter than SNIFF_BYTES are sniffed at the end."""
        self.sniffed = True
        self.extension = sniff_container(self.head)
        if self.extension is None:
            raise _Reject(unsupported_format())

    def callbacks(self) -> dict:
        return {
            "on_part_begin": self.on_part_begin,
            "on_header_field": self.on_header_field,
            "on_header_value": self.on_header_value,
            "on_header_end": self.on_header_end,
            "on_headers_finished": self.on_headers_finished,
            "on_part_data": self.on_part_data,
            "on_part_end": self.on_part_end,
        }


async def _drain(request: Request, limit: int) -> None:
    """Read and discard the rest of the body so the client receives our error response.

    Browsers report a reset connection, not the response, if the server stops
    reading mid-upload. Bounded, so it cannot be used to keep a connection busy.
    """
    drained = 0
    try:
        async for chunk in request.stream():
            drained += len(chunk)
            if drained > limit:
                break
    except (ClientDisconnect, RuntimeError):
        pass


def _write_all(handle, chunks: list[bytes]) -> None:
    for chunk in chunks:
        handle.write(chunk)


async def receive_upload(request: Request, incoming_dir: Path, max_bytes: int) -> ReceivedFile:
    """Stream the request's ``file`` part to a new file in ``incoming_dir``.

    The caller owns the returned file and must move or delete it.
    """
    content_type, options = parse_options_header(request.headers.get("content-type", ""))
    boundary = options.get(b"boundary")
    if content_type != b"multipart/form-data" or not boundary:
        raise ApiError(415, "INVALID_UPLOAD", "Send the video as multipart/form-data in a field named “file”.")

    declared = request.headers.get("content-length")
    if declared is not None and declared.isdigit() and int(declared) > max_bytes + OVERHEAD_ALLOWANCE:
        await _drain(request, max_bytes * 2)
        raise too_large(max_bytes)

    incoming_dir.mkdir(parents=True, exist_ok=True)
    path = incoming_dir / f"{secrets.token_hex(16)}.part"
    receiver = _Receiver(max_bytes)
    parser = MultipartParser(boundary, receiver.callbacks())
    completed = False

    try:
        with open(path, "wb") as handle:
            try:
                async for chunk in request.stream():
                    parser.write(chunk)
                    if receiver.pending:
                        chunks, receiver.pending = receiver.pending, []
                        await run_in_threadpool(_write_all, handle, chunks)
                parser.finalize()
                if receiver.file_seen and receiver.size and not receiver.sniffed:
                    receiver.sniff()
            except _Reject as rejected:
                await _drain(request, max_bytes * 2)
                raise rejected.error from None
            except MultipartParseError:
                raise ApiError(400, "INVALID_UPLOAD", "The upload was malformed.") from None

        if not receiver.file_seen:
            raise ApiError(400, "INVALID_UPLOAD", "No file was uploaded. Use a form field named “file”.")
        if receiver.size == 0:
            raise ApiError(400, "EMPTY_FILE", "This file contains no data.")
        if not receiver.sniffed or receiver.extension is None:
            raise unsupported_format()

        completed = True
        return ReceivedFile(
            path=path,
            client_filename=receiver.filename,
            size_bytes=receiver.size,
            sha256=receiver.hasher.hexdigest(),
            extension=receiver.extension,
        )
    finally:
        if not completed:
            path.unlink(missing_ok=True)
