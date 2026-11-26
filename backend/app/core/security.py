"""Session tokens and file-name sanitising."""

from __future__ import annotations

import hashlib
import re
import secrets
import unicodedata

SESSION_TOKEN_BYTES = 32


def new_session_token() -> str:
    """A 256-bit random token. Only its hash is ever stored."""
    return secrets.token_urlsafe(SESSION_TOKEN_BYTES)


def hash_session_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def looks_like_session_token(token: str) -> bool:
    return 32 <= len(token) <= 128 and re.fullmatch(r"[A-Za-z0-9_-]+", token) is not None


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
