import json
import logging
import os
import time
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.core.access_log import FILE_NAME, prune_access_logs
from app.core.client_ip import parse_networks, resolve_client_ip
from app.core.config import Settings
from app.main import create_app
from app.services.visits import hourly_visits

from .conftest import upload

TUNNEL = "172.18.0.1"
TRUSTED = parse_networks(TUNNEL)


@pytest.mark.parametrize(
    ("peer", "header", "expected"),
    [
        (TUNNEL, "203.0.113.7", "203.0.113.7"),  # through the tunnel: the visitor
        (TUNNEL, " 2001:db8::5 ", "2001:db8::5"),  # IPv6, whitespace trimmed
        (TUNNEL, "not-an-ip", TUNNEL),  # malformed header falls back to the peer
        (TUNNEL, None, TUNNEL),  # no header
        ("198.51.100.9", "203.0.113.7", "198.51.100.9"),  # untrusted peer cannot choose its address
        ("testclient", "203.0.113.7", "testclient"),  # non-IP peer is never trusted
        (None, "203.0.113.7", "unknown"),
    ],
)
def test_resolve_client_ip(peer, header, expected):
    assert resolve_client_ip(peer, header, TRUSTED) == expected


def test_no_trusted_proxies_means_header_is_ignored():
    assert resolve_client_ip(TUNNEL, "203.0.113.7", ()) == TUNNEL


def test_bad_trusted_proxies_fail_at_startup():
    with pytest.raises(ValueError, match="FORGE_TRUSTED_PROXIES"):
        Settings(_env_file=None, trusted_proxies="tunnel")


@pytest.fixture
def logged_app(env, tmp_path):
    logs = tmp_path / "access"
    env.settings.trusted_proxies = TUNNEL
    env.settings.access_log_dir = logs
    app = create_app(env.settings, session_factory=env.sessions, storage=env.storage, redis=env.redis)
    yield app, logs
    for handler in list(logging.getLogger("forge.access").handlers):
        handler.close()
        logging.getLogger("forge.access").removeHandler(handler)


def entries(logs):
    for handler in logging.getLogger("forge.access").handlers:
        handler.flush()
    return [json.loads(line) for line in (logs / FILE_NAME).read_text().splitlines()]


def test_access_log_records_the_visitor_ip_only_there(logged_app, caplog):
    app, logs = logged_app
    through_tunnel = TestClient(app, base_url="http://localhost:8000", client=(TUNNEL, 40000))
    spoofing = TestClient(app, base_url="http://localhost:8000", client=("198.51.100.9", 40001))
    with caplog.at_level(logging.INFO, logger="forge.http"):
        assert through_tunnel.get("/api/v1/wallet/policy", headers={"CF-Connecting-IP": "203.0.113.7"}).status_code == 200
        assert spoofing.get("/api/v1/wallet/policy", headers={"CF-Connecting-IP": "192.0.2.1"}).status_code == 200
    rows = entries(logs)
    assert [(row["client_ip"], row["path"], row["status"]) for row in rows] == [
        ("203.0.113.7", "/api/v1/wallet/policy", 200),
        ("198.51.100.9", "/api/v1/wallet/policy", 200),
    ]
    assert all({"ts", "method", "duration_ms", "request_id"} <= row.keys() for row in rows)
    # The container log keeps its old shape: no IP.
    http_records = [record for record in caplog.records if record.name == "forge.http"]
    assert http_records and not any(hasattr(record, "client_ip") for record in http_records)


def test_no_access_log_without_a_directory(env, tmp_path):
    env.settings.access_log_dir = None
    app = create_app(env.settings, session_factory=env.sessions, storage=env.storage, redis=env.redis)
    TestClient(app).get("/api/v1/wallet/policy")
    assert not list(tmp_path.glob("**/" + FILE_NAME))


def test_rate_limits_key_on_the_visitor_not_the_tunnel(env, logged_app, clips):
    app, _logs = logged_app
    env.settings.session_rate_limit = 1

    def visitor(ip):
        client = TestClient(app, base_url="http://localhost:8000", client=(TUNNEL, 40000),
                            headers={"Origin": "http://localhost:3000", "CF-Connecting-IP": ip})
        return upload(client, clips["valid"]).status_code

    assert visitor("203.0.113.7") == 201
    assert visitor("203.0.113.7") == 429  # the same visitor's second new session
    assert visitor("203.0.113.8") == 201  # a different visitor through the same tunnel


def test_prune_deletes_only_files_past_retention(tmp_path):
    now = time.time()
    old = tmp_path / (FILE_NAME + ".2026-11-01")
    recent = tmp_path / (FILE_NAME + ".2026-11-30")
    current = tmp_path / FILE_NAME
    unrelated = tmp_path / "other.log"
    for path in (old, recent, current, unrelated):
        path.write_text("{}\n")
    os.utime(old, (now - 15 * 86400, now - 15 * 86400))
    os.utime(recent, (now - 3 * 86400, now - 3 * 86400))
    os.utime(unrelated, (now - 30 * 86400, now - 30 * 86400))
    assert prune_access_logs(tmp_path, 14, now=now) == 1
    assert not old.exists() and recent.exists() and current.exists() and unrelated.exists()
    assert prune_access_logs(None, 14) == 0


def test_hourly_visits_counts_page_views_and_unique_ips():
    base = datetime(2026, 12, 3, 20, 5, tzinfo=UTC)

    def line(minutes, ip, path):
        return json.dumps({"ts": (base + timedelta(minutes=minutes)).isoformat(), "client_ip": ip, "path": path})

    lines = [
        line(0, "203.0.113.7", "/api/v1/wallet/policy"),
        line(1, "203.0.113.7", "/api/v1/wallet/policy"),
        line(2, "203.0.113.7", "/api/v1/engines"),
        line(3, "203.0.113.8", "/api/v1/wallet/policy"),
        line(4, "172.18.0.1", "/api/v1/health/live"),  # health checks are skipped
        line(60, "203.0.113.9", "/api/v1/wallet/policy"),
        line(-120, "203.0.113.10", "/api/v1/wallet/policy"),  # before `since`
        "not json",
    ]
    rows, unique = hourly_visits(lines, since=base - timedelta(minutes=10))
    assert rows == [
        {"hour_utc": "2026-12-03T20:00:00+00:00", "requests": 4, "unique_ips": 2, "page_views": 3, "page_view_unique_ips": 2},
        {"hour_utc": "2026-12-03T21:00:00+00:00", "requests": 1, "unique_ips": 1, "page_views": 1, "page_view_unique_ips": 1},
    ]
    assert unique == 3
