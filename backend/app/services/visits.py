"""Hourly visitor counts from the access log (``python -m app.cli visits``).

Page views are approximated by requests for the holder policy, which the
Pricing, Studio and Ecosystem pages fetch once per load. Pages that never call
the API (home, guides) are not counted.
"""

from __future__ import annotations

import json
from collections import defaultdict
from collections.abc import Iterable
from datetime import UTC, datetime, timedelta
from pathlib import Path

from app.core.access_log import FILE_NAME

PAGE_VIEW_PATH = "/api/v1/wallet/policy"
_SKIP_PATHS = ("/api/v1/health",)


def read_lines(directory: Path | None) -> Iterable[str]:
    if directory is None or not directory.is_dir():
        return
    for path in sorted(directory.glob(FILE_NAME + "*")):
        try:
            with path.open(encoding="utf-8") as stream:
                yield from stream
        except OSError:
            continue


def hourly_visits(lines: Iterable[str], *, since: datetime) -> tuple[list[dict], int]:
    """Per UTC hour: API requests and unique IPs, plus page views and their unique IPs.

    Also returns the number of unique IPs over the whole period.
    """
    requests: dict[datetime, int] = defaultdict(int)
    ips: dict[datetime, set[str]] = defaultdict(set)
    views: dict[datetime, int] = defaultdict(int)
    viewers: dict[datetime, set[str]] = defaultdict(set)
    everyone: set[str] = set()
    for line in lines:
        try:
            entry = json.loads(line)
            ts = datetime.fromisoformat(entry["ts"])
        except (ValueError, KeyError, TypeError):
            continue
        path = entry.get("path") or ""
        ip = entry.get("client_ip")
        if ts < since or not ip or path.startswith(_SKIP_PATHS):
            continue
        hour = ts.astimezone(UTC).replace(minute=0, second=0, microsecond=0)
        requests[hour] += 1
        ips[hour].add(ip)
        everyone.add(ip)
        if path == PAGE_VIEW_PATH:
            views[hour] += 1
            viewers[hour].add(ip)
    rows = [
        {
            "hour_utc": hour.isoformat(),
            "requests": requests[hour],
            "unique_ips": len(ips[hour]),
            "page_views": views[hour],
            "page_view_unique_ips": len(viewers[hour]),
        }
        for hour in sorted(requests)
    ]
    return rows, len(everyone)


def visits_report(directory: Path | None, *, hours: int, now: datetime | None = None) -> dict:
    now = now or datetime.now(UTC)
    since = now - timedelta(hours=hours)
    rows, unique = hourly_visits(read_lines(directory), since=since)
    return {
        "since": since.isoformat(),
        "hours": rows,
        "total_requests": sum(row["requests"] for row in rows),
        "total_page_views": sum(row["page_views"] for row in rows),
        "unique_ips": unique,
    }
