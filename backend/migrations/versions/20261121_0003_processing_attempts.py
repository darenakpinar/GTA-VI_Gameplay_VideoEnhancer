"""Expose physical attempts from the append-only transition history."""

from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Every successful claim inserts exactly one QUEUED -> VALIDATING event.
    # The closing event and its metrics belong to that same generation.
    op.execute("""
        CREATE VIEW processing_attempts AS
        SELECT start_event.id AS id, start_event.job_id, start_event.attempt,
               start_event.worker_id, start_event.created_at AS started_at,
               finish.created_at AS finished_at,
               CASE WHEN finish.to_status = 'QUEUED' THEN 'RETRY'
                    ELSE COALESCE(finish.to_status, 'RUNNING') END AS outcome,
               finish.from_status AS final_stage, finish.data AS metrics
        FROM job_events AS start_event
        LEFT JOIN job_events AS finish ON finish.job_id = start_event.job_id
            AND finish.attempt = start_event.attempt
            AND finish.from_status IN ('VALIDATING','PROCESSING','ENCODING','FINALIZING')
            AND finish.to_status IN ('QUEUED','COMPLETED','FAILED','CANCELLED')
        WHERE start_event.from_status = 'QUEUED' AND start_event.to_status = 'VALIDATING'
    """)


def downgrade() -> None:
    op.execute("DROP VIEW processing_attempts")
