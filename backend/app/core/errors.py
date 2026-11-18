"""One error shape for every client-facing failure.

The body matches the frontend's ``APIError`` type:
``{"code", "message", "retryable", "details"?}``. Messages are written for
end users and never contain server paths, SQL, stack traces or FFmpeg output.
"""

from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger("forge.api")


class ApiError(Exception):
    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        *,
        retryable: bool = False,
        details: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.retryable = retryable
        self.details = details
        self.headers = headers


def not_found(what: str = "resource") -> ApiError:
    # The same response whether the row is missing or belongs to someone else,
    # so identifiers cannot be probed across owners.
    code = {"job": "JOB_NOT_FOUND", "upload": "UPLOAD_NOT_FOUND"}.get(what, "NOT_FOUND")
    return ApiError(404, code, f"That {what} does not exist or is no longer available.")


def _body(code: str, message: str, retryable: bool = False, details: dict[str, Any] | None = None) -> dict[str, Any]:
    body: dict[str, Any] = {"code": code, "message": message, "retryable": retryable}
    if details:
        body["details"] = details
    return body


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def _api_error(_request: Request, exc: ApiError) -> JSONResponse:
        return JSONResponse(
            _body(exc.code, exc.message, exc.retryable, exc.details),
            status_code=exc.status_code,
            headers=exc.headers,
        )

    @app.exception_handler(RequestValidationError)
    async def _validation_error(_request: Request, exc: RequestValidationError) -> JSONResponse:
        fields = [
            {"field": ".".join(str(part) for part in error["loc"] if part != "body"), "issue": error["msg"]}
            for error in exc.errors()
        ]
        return JSONResponse(
            _body("INVALID_REQUEST", "The request was not valid.", details={"fields": fields}),
            status_code=422,
        )

    @app.exception_handler(StarletteHTTPException)
    async def _http_error(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = {404: "NOT_FOUND", 405: "METHOD_NOT_ALLOWED"}.get(exc.status_code, f"HTTP_{exc.status_code}")
        message = exc.detail if isinstance(exc.detail, str) else "The request could not be completed."
        return JSONResponse(_body(code, message), status_code=exc.status_code, headers=exc.headers)

    @app.exception_handler(Exception)
    async def _unhandled(request: Request, exc: Exception) -> JSONResponse:
        # Full detail goes to the server log only.
        logger.exception("unhandled error", extra={"path": request.url.path, "method": request.method})
        return JSONResponse(
            _body("INTERNAL_ERROR", "Something went wrong on our side. Please try again.", retryable=True),
            status_code=500,
        )
