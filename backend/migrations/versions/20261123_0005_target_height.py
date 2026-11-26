"""Store explicit gameplay export heights and include them in request deduplication."""

import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None

TABLE = "enhancement_jobs"
CHECK = "ck_enhancement_jobs_target_height_valid"
INDEX = "uq_enhancement_jobs_active_request"
ACTIVE = sa.text("status IN ('QUEUED', 'VALIDATING', 'PROCESSING', 'ENCODING', 'FINALIZING')")
KEY = ["input_asset_id", "engine", "preset", "upscale_factor"]


def _index(columns: list[str]) -> None:
    op.create_index(INDEX, TABLE, columns, unique=True, sqlite_where=ACTIVE, postgresql_where=ACTIVE)


def upgrade() -> None:
    with op.batch_alter_table(TABLE) as batch:
        batch.drop_index(INDEX)
        batch.add_column(sa.Column("target_height", sa.SmallInteger(), nullable=False, server_default=sa.text("0")))
        batch.create_check_constraint(op.f(CHECK), "target_height = 0 OR (engine = 'gameplay' AND upscale_factor = 1 AND target_height IN (1440, 2160))")
    _index([*KEY, "target_height"])


def downgrade() -> None:
    if not op.get_context().as_sql and op.get_bind().execute(
        sa.text("SELECT 1 FROM enhancement_jobs WHERE target_height <> 0 LIMIT 1")
    ).first():
        raise RuntimeError("Explicit export targets exist. Preserve the rows and use forward recovery.")
    with op.batch_alter_table(TABLE) as batch:
        batch.drop_index(INDEX)
        batch.drop_constraint(op.f(CHECK), type_="check")
        batch.drop_column("target_height")
    _index(KEY)
