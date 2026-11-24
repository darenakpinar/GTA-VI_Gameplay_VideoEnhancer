"""Session tokens, signed media URLs and file-name sanitising."""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import time
import unicodedata
import uuid

SESSION_TOKEN_BYTES = 32


def new_session_token() -> str:
    """A 256-bit random token. Only its hash is ever stored."""
    return secrets.token_urlsafe(SESSION_TOKEN_BYTES)


def hash_session_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def looks_like_session_token(token: str) -> bool:
    return 32 <= len(token) <= 128 and re.fullmatch(r"[A-Za-z0-9_-]+", token) is not None


# --- Signed media URLs ------------------------------------------------------
#
# A <video> element and a download link cannot attach custom headers, and a
# cross-site deployment may not send the session cookie with them. Media URLs
# therefore carry a short-lived HMAC signature, the same model as an S3
# presigned URL. They are only ever issued to the asset's owner.


def media_url_expiry(ttl_seconds: int, now: float | None = None) -> int:
    """Expiry rounded to the TTL window.

    Rounding keeps the URL identical across polls inside one window, so a
    playing <video> is not reloaded every time the job is refreshed. The URL
    stays valid for between one and two TTLs.
    """
    now = time.time() if now is None else now
    return (int(now // ttl_seconds) + 2) * ttl_seconds


def sign_media(secret_key: str, asset_id: uuid.UUID, expires_at: int) -> str:
    message = f"media:{asset_id.hex}:{expires_at}".encode()
    return hmac.new(secret_key.encode("utf-8"), message, hashlib.sha256).hexdigest()


def verify_media_signature(
    secret_key: str, asset_id: uuid.UUID, expires_at: int, signature: str, now: float | None = None
) -> bool:
    now = time.time() if now is None else now
    if expires_at < now:
        return False
    expected = sign_media(secret_key, asset_id, expires_at)
    return hmac.compare_digest(expected, signature)


# --- File names --------------------------------------------------------------

_UNSAFE = re.compile(r'[\x00-\x1f\x7f<>:"/\\|?*]')


def sanitize_display_name(raw: str | None, fallback: str = "video.mp4") -> str:
    """Reduce a client-supplied file name to something safe to show and echo.

    The result is used for display and for ``Content-Disposition`` only. It is
    never used to build a storage path.
    """
    if not raw:
        return fallback
    name = unicodedata.normalize("NFC", raw)
    # Drop any directory part, whichever separator the client used.
    name = name.replace("\\", "/").rsplit("/", 1)[-1]
    name = _UNSAFE.sub("_", name).strip(" .")
    if not name:
        return fallback
    if len(name) > 200:
        stem, dot, ext = name.rpartition(".")
        name = f"{stem[: 200 - len(ext) - 1]}.{ext}" if dot and len(ext) <= 8 else name[:200]
    return name


def output_display_name(source_name: str, upscale_factor: int, target_height: int = 0) -> str:
    stem = source_name.rsplit(".", 1)[0] if "." in source_name else source_name
    output = f"{target_height}p" if target_height else f"{upscale_factor}x"
    return f"{stem[:180]}-forge-{output}.mp4"
