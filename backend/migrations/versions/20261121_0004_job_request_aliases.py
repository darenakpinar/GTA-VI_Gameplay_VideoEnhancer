"""Remember alternate request keys when active jobs are coalesced."""

import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "job_request_aliases",
        sa.Column("key_digest", sa.String(64), primary_key=True),
        sa.Column("job_id", sa.Uuid(), sa.ForeignKey("enhancement_jobs.id", ondelete="CASCADE"), nullable=False),
    )
    op.create_index("ix_job_request_aliases_job_id", "job_request_aliases", ["job_id"])


def downgrade() -> None:
    op.drop_table("job_request_aliases")
