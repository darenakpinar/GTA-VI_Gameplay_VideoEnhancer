"""One small ASGI middleware: session cookie, security headers, request and access logs."""

from __future__ import annotations

import logging
import time
import uuid
from http.cookies import SimpleCookie

from starlette.datastructures import Headers, MutableHeaders
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.client_ip import FORWARDED_HEADER, resolve_client_ip
from app.core.config import Settings

logger = logging.getLogger("forge.http")


def session_cookie_header(settings: Settings, token: str) -> str:
    cookie: SimpleCookie = SimpleCookie()
    name = settings.session_cookie_name
    cookie[name] = token
    cookie[name]["path"] = "/"
    cookie[name]["max-age"] = str(settings.session_ttl_days * 24 * 3600)
    # Not readable from JavaScript, and not sent on cross-site requests.
    cookie[name]["httponly"] = True
    cookie[name]["samesite"] = "Lax"
    if settings.session_cookie_secure:
        cookie[name]["secure"] = True
    return cookie.output(header="").strip()


class ResponseMiddleware:
    def __init__(self, app: ASGIApp, settings: Settings, access_logger: logging.Logger | None = None) -> None:
        self.app = app
        self.settings = settings
        # Separate from the container log: the only place a visitor's IP is written.
        self.access_logger = access_logger

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        request_id = str(uuid.uuid4())
        scope.setdefault("state", {})["request_id"] = request_id
        started = time.perf_counter()
        status_code = 500

        async def send_wrapper(message: Message) -> None:
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = message["status"]
                headers = MutableHeaders(scope=message)
                headers.setdefault("Cache-Control", "private, no-store")
                headers.setdefault("X-Content-Type-Options", "nosniff")
                headers["X-Request-ID"] = request_id
                headers.setdefault("Referrer-Policy", "no-referrer")
                token = (scope.get("state") or {}).get("new_session_token")
                if token:
                    headers.append("Set-Cookie", session_cookie_header(self.settings, token))
            await send(message)

        try:
            if scope["method"] not in {"GET", "HEAD", "OPTIONS"}:
                origin = Headers(scope=scope).get("origin")
                if origin not in self.settings.cors_origin_list:
                    error = JSONResponse({"code": "ORIGIN_INVALID", "message": "Open FORGE to continue.", "retryable": False}, status_code=403)
                    await error(scope, receive, send_wrapper)
                    return
            await self.app(scope, receive, send_wrapper)
        finally:
            # Keep query strings out of request logs.
            fields = {
                "request_id": request_id,
                "method": scope.get("method"),
                "path": scope.get("path"),
                "status": status_code,
                "duration_ms": round((time.perf_counter() - started) * 1000, 1),
            }
            logger.info("request", extra=fields)
            if self.access_logger is not None:
                peer = (scope.get("client") or (None,))[0]
                forwarded = Headers(scope=scope).get(FORWARDED_HEADER)
                ip = resolve_client_ip(peer, forwarded, self.settings.trusted_proxy_networks)
                self.access_logger.info("request", extra={**fields, "client_ip": ip})
