"""Record wallet connections and verifications, for counting holders over time.

Self-contained (no imports from ``app``), so it keeps describing this revision
even as the models change.

Revision ID: 0006
Revises: 0005
Create Date: 2026-11-29
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0006"
down_revision: str | Sequence[str] | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE = "wallet_connections"


def upgrade() -> None:
    op.create_table(
        TABLE,
        sa.Column("id", sa.BigInteger().with_variant(sa.Integer(), "sqlite"), autoincrement=True, nullable=False),
        sa.Column("chain_id", sa.BigInteger(), nullable=False),
        sa.Column("address", sa.String(length=42), nullable=False),
        sa.Column("event", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("event IN ('connected', 'verified')", name=op.f("ck_wallet_connections_event_valid")),
        sa.CheckConstraint("length(address) = 42", name=op.f("ck_wallet_connections_address_length")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_wallet_connections")),
    )
    op.create_index("ix_wallet_connections_created_at", TABLE, ["created_at"], unique=False)
    op.create_index("ix_wallet_connections_address", TABLE, ["address"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_wallet_connections_address", table_name=TABLE)
    op.drop_index("ix_wallet_connections_created_at", table_name=TABLE)
    op.drop_table(TABLE)
