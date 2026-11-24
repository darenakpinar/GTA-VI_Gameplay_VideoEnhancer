"""Allow native resolution for gameplay jobs.

Revision ID: 0002
Revises: 0001
"""

from alembic import op
from sqlalchemy import text

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

NAME = "ck_enhancement_jobs_upscale_factor_range"
LEGACY = "upscale_factor BETWEEN 2 AND 4"
GAMEPLAY = (
    "(engine = 'gameplay' AND upscale_factor IN (1, 2)) OR "
    "(engine <> 'gameplay' AND upscale_factor BETWEEN 2 AND 4)"
)


def _check_rows(condition: str) -> None:
    if not op.get_context().as_sql and op.get_bind().execute(
        text(f"SELECT 1 FROM enhancement_jobs WHERE NOT ({condition}) LIMIT 1")  # noqa: S608 - module-owned CHECK expression
    ).first():
        raise RuntimeError("Existing job scales are incompatible with this revision. Preserve the rows and use forward recovery.")


def upgrade() -> None:
    _check_rows(GAMEPLAY)
    with op.batch_alter_table("enhancement_jobs") as batch:
        batch.drop_constraint(op.f(NAME), type_="check")
        batch.create_check_constraint(op.f(NAME), GAMEPLAY)


def downgrade() -> None:
    _check_rows(LEGACY)
    with op.batch_alter_table("enhancement_jobs") as batch:
        batch.drop_constraint(op.f(NAME), type_="check")
        batch.create_check_constraint(op.f(NAME), LEGACY)
