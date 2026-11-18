"""Fixed-window rate limiting on Redis."""

from __future__ import annotations

import logging
import time

from redis import Redis
from redis.exceptions import RedisError

logger = logging.getLogger("forge.ratelimit")


class RateLimited(Exception):
    def __init__(self, retry_after: int) -> None:
        super().__init__("rate limit exceeded")
        self.retry_after = retry_after


def enforce(redis: Redis, scope: str, identity: str, limit: int, window_seconds: int) -> None:
    """Count one request for ``identity``; raise RateLimited once the window is full.

    If Redis is unreachable the request is allowed and the failure is logged:
    uploads keep working through a Redis outage, and the other limits
    (file size, active jobs per owner) do not depend on Redis.
    """
    if limit <= 0:
        return
    window = int(time.time() // window_seconds)
    key = f"forge:ratelimit:{scope}:{identity}:{window}"
    try:
        pipeline = redis.pipeline()
        pipeline.incr(key)
        pipeline.expire(key, window_seconds + 5)
        count = int(pipeline.execute()[0])
    except RedisError:
        logger.warning("rate limiter unavailable; allowing request", extra={"scope": scope})
        return
    if count > limit:
        raise RateLimited(retry_after=window_seconds - int(time.time() % window_seconds))
