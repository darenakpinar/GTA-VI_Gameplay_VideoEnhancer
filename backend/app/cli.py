"""Maintenance commands: ``python -m app.cli <command>``.

    cleanup     delete expired files, then the metadata that described them
    recover     requeue or fail jobs whose worker died; re-send lost queue messages
    usage       seven-day product usage from the database
    visits      hourly requests, page views and unique IPs from the access log (--hours, default 48)
    reset-dev   wipe ALL local data: database rows, stored videos, queue (development only)
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys

from sqlalchemy import delete

from app.core.config import get_settings
from app.core.logging import configure_logging
from app.db.models import EnhancementJob, GuestSession, JobEvent, MediaAsset, Owner
from app.db.session import session_scope
from app.services.usage import weekly_usage
from app.services.visits import visits_report
from app.workers.maintenance import cleanup, recover_and_resend
from app.workers.runtime import build_runtime


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli", description=__doc__.split("\n\n")[0])
    parser.add_argument("command", choices=["cleanup", "recover", "usage", "visits", "reset-dev"])
    parser.add_argument("--yes", action="store_true", help="confirm reset-dev")
    parser.add_argument("--hours", type=int, default=48, help="visits: how many hours back (default 48)")
    args = parser.parse_args(argv)

    settings = get_settings()
    configure_logging(settings.log_level)
    if args.command == "visits":
        # Reads only the access log files: no database, storage or queue needed.
        print(json.dumps(visits_report(settings.access_log_dir, hours=args.hours), indent=2))
        return 0
    runtime = build_runtime(settings)

    if args.command == "usage":
        with session_scope(runtime.sessions) as session:
            print(json.dumps(weekly_usage(session)))
    elif args.command == "cleanup":
        cleanup(runtime)
    elif args.command == "recover":
        print(recover_and_resend(runtime))
    else:
        if settings.environment == "production":
            print("reset-dev refuses to run when FORGE_ENVIRONMENT=production", file=sys.stderr)
            return 2
        if not args.yes:
            print("This deletes every job, upload and output in the local environment. Re-run with --yes.", file=sys.stderr)
            return 2
        with session_scope(runtime.sessions) as session:
            for model in (JobEvent, EnhancementJob, MediaAsset, GuestSession, Owner):
                session.execute(delete(model))
        if settings.storage_backend == "local":
            shutil.rmtree(settings.storage_root, ignore_errors=True)
        else:
            for key, _modified in list(runtime.storage.iter_keys()):
                runtime.storage.delete(key)
        shutil.rmtree(settings.work_dir, ignore_errors=True)
        try:
            for key in runtime.redis.scan_iter(match="rq:*"):
                runtime.redis.delete(key)
            for key in runtime.redis.scan_iter(match="forge:*"):
                runtime.redis.delete(key)
        except Exception:  # noqa: BLE001
            print("Redis was not reachable; queue keys were not cleared.", file=sys.stderr)
        print("Local data reset.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
