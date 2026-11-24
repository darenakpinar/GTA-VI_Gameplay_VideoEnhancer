"""Alembic environment.

The URL comes from the application's settings (``FORGE_DATABASE_URL``), or
from ``-x url=...`` / ``config.attributes["url"]`` when a caller (such as the
test suite) wants to migrate a specific database.
"""

from __future__ import annotations

from logging.config import fileConfig

from alembic import context

from app.core.config import get_settings
from app.db import models  # noqa: F401 - registers the tables on Base.metadata
from app.db.base import Base
from app.db.session import build_engine

config = context.config
if config.config_file_name is not None and not config.attributes.get("skip_logging"):
    fileConfig(config.config_file_name, disable_existing_loggers=False)

target_metadata = Base.metadata


def _url() -> str:
    return config.attributes.get("url") or context.get_x_argument(as_dictionary=True).get("url") or get_settings().database_url


def run_migrations_offline() -> None:
    """Emit SQL without connecting (``alembic upgrade head --sql``)."""
    context.configure(
        url=_url(),
        target_metadata=target_metadata,
        literal_binds=True,
        compare_type=True,
        render_as_batch=_url().startswith("sqlite"),
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    url = _url()
    engine = build_engine(url)
    sqlite = url.startswith("sqlite")
    try:
        with engine.connect() as connection:
            if sqlite:
                # Batch migration replaces a table by dropping the old copy.
                # Keep existing child rows and validate references before commit.
                connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
                connection.commit()
                connection.exec_driver_sql("BEGIN IMMEDIATE")
            context.configure(
                connection=connection,
                target_metadata=target_metadata,
                compare_type=True,
                render_as_batch=sqlite,
            )
            with context.begin_transaction():
                context.run_migrations()
                if sqlite:
                    if connection.exec_driver_sql("PRAGMA foreign_key_check").first():
                        raise RuntimeError("SQLite migration created invalid foreign keys")
                    connection.commit()
    finally:
        engine.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
