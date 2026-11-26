# FORGE / ClipRescue — Database design

PostgreSQL is the supported production database. The schema is defined by
SQLAlchemy 2.x models in [`backend/app/db/models.py`](../backend/app/db/models.py)
and created by Alembic migrations in [`backend/migrations`](../backend/migrations).
The same schema runs on SQLite for zero-setup development and for the default
test run; every constraint described here is enforced on both.

Video bytes are never stored in the database. Rows hold metadata and an opaque
`storage_key` that points into private object storage.

## Entity-relationship diagram

```mermaid
erDiagram
    owners ||--o{ guest_sessions : "authenticates as"
    owners ||--o{ media_assets : owns
    owners ||--o{ enhancement_jobs : owns
    media_assets ||--o{ enhancement_jobs : "input (kind = original)"
    media_assets |o--o| enhancement_jobs : "output (kind = processed)"
    enhancement_jobs ||--o{ job_events : history

    owners {
        uuid id PK
        varchar kind "guest | user"
        timestamptz created_at
    }
    guest_sessions {
        uuid id PK
        uuid owner_id FK "ON DELETE CASCADE"
        varchar token_hash UK "SHA-256 of the cookie token"
        timestamptz created_at
        timestamptz last_seen_at
        timestamptz expires_at
        timestamptz revoked_at "nullable"
    }
    media_assets {
        uuid id PK
        uuid owner_id FK "ON DELETE RESTRICT"
        varchar kind "original | processed"
        varchar storage_backend "local | s3"
        varchar storage_key UK "opaque, server-generated"
        varchar display_name "sanitised"
        bigint size_bytes
        varchar sha256
        float duration_seconds
        int width
        int height
        float frame_rate "nullable"
        varchar video_codec
        varchar audio_codec "nullable"
        timestamptz created_at
        timestamptz expires_at "retention date"
        timestamptz purged_at "nullable: file deleted"
    }
    enhancement_jobs {
        uuid id PK
        uuid owner_id FK "ON DELETE RESTRICT"
        uuid input_asset_id FK "composite, with owner_id + kind"
        uuid output_asset_id FK "nullable, unique, composite"
        varchar status "8 states"
        float progress "nullable, measured 0..1"
        varchar engine
        varchar preset
        smallint upscale_factor
        varchar idempotency_key "nullable, unique per owner"
        int attempt_count
        int max_attempts
        uuid claim_token "nullable: the worker's fencing token"
        varchar worker_id "nullable"
        timestamptz heartbeat_at "nullable"
        timestamptz cancel_requested_at "nullable"
        varchar error_code "nullable"
        text error_message "nullable, client-safe"
        timestamptz created_at
        timestamptz queued_at
        timestamptz started_at "nullable"
        timestamptz finished_at "nullable"
        timestamptz deleted_at "nullable: hidden from history"
    }
    job_events {
        bigint id PK
        uuid job_id FK "ON DELETE CASCADE"
        varchar event_type
        varchar from_status "nullable"
        varchar to_status "nullable"
        int attempt "nullable"
        varchar worker_id "nullable"
        jsonb data "nullable: internal diagnostics"
        timestamptz created_at
    }
```

## Tables

### `owners`

The principal that owns assets and jobs. Today every owner is an anonymous
guest (`kind = 'guest'`). When accounts are added, credentials live in a new
table beside this one and `kind` becomes `'user'`; nothing that references
`owners.id` changes. The table holds no personal data: no name, email, IP
address or user agent.

### `guest_sessions`

A browser session that authenticates as an owner. The cookie carries a random
256-bit token. Only its SHA-256 digest is stored (`token_hash`, unique, with a
CHECK that it is 64 characters), so a leaked database does not yield usable
cookies. Sessions expire (`expires_at`) and can be revoked (`revoked_at`).

### `media_assets`

One stored file: an `original` upload or a `processed` output. All technical
metadata is measured by FFprobe on the server, never taken from the client.
`storage_key` is random and server-generated (`originals/ab/<32 hex>.mp4`); it
contains no owner id, job id or file name. `expires_at` is the retention date
and `purged_at` records that the file has been deleted, leaving the row as a
tombstone for job history.

### `enhancement_jobs`

A request to turn one original asset into one processed asset, plus the state
a worker needs to run it safely: the attempt counter, the claim token, the
heartbeat and the cancel flag.

### `job_events`

Append-only processing history: every state change, retry, recovery, cancel
request and deletion, with the attempt number and the worker. `data` holds
internal diagnostics (durations, sizes, the FFmpeg stderr tail of a failure).
It is never returned by the API. Successful jobs record queue wait, processing
time, input duration and output size here, which is the raw material for cost
per enhanced minute.

## Relationships that matter

**Every asset and job has an owner.** `owner_id` is `NOT NULL` with a foreign
key on both tables.

**A job can only use its own owner's files, and only the right kind of file.**
The job's asset references are composite foreign keys:

```sql
FOREIGN KEY (input_asset_id,  owner_id, input_asset_kind)
    REFERENCES media_assets (id, owner_id, kind)
FOREIGN KEY (output_asset_id, owner_id, output_asset_kind)
    REFERENCES media_assets (id, owner_id, kind)
```

`input_asset_kind` and `output_asset_kind` are constant columns pinned by CHECK
constraints to `'original'` and `'processed'`. The target of these keys is the
unique constraint `media_assets (id, owner_id, kind)`. The effect is that a job
row pointing at another owner's asset, or using a processed file as input,
cannot exist, even if application code has a bug. The API also checks
ownership and answers "not found" first; the database is the backstop.

**One output belongs to exactly one job.** `output_asset_id` is unique.

**A job's status agrees with its columns.** CHECK constraints tie them
together:

| Constraint | Rule |
| --- | --- |
| `status_valid` | status is one of the eight states |
| `finished_iff_terminal` | `finished_at` is set exactly when the status is COMPLETED, FAILED or CANCELLED |
| `output_iff_completed` | `output_asset_id` is set exactly when the status is COMPLETED |
| `failed_has_error` | a FAILED job has an `error_code` |
| `running_has_claim` | VALIDATING, PROCESSING, ENCODING and FINALIZING require a `claim_token` |
| `queued_has_no_claim` | a QUEUED job has no `claim_token` |
| `progress_range`, `attempts_range`, `upscale_factor_range` | numeric sanity |

`media_assets` has the equivalent checks for size, duration, dimensions,
the SHA-256 length, audio-field consistency and `expires_at > created_at`.

## Indexes

| Index | Purpose |
| --- | --- |
| `enhancement_jobs (owner_id, created_at)` | an owner's job history, newest first |
| `enhancement_jobs (input_asset_id)` | "is this upload still in use?" and the foreign key |
| `uq_enhancement_jobs_active_request` — unique, partial: `(input_asset_id, engine, preset, upscale_factor) WHERE status` is unfinished | duplicate-submission protection |
| `uq_enhancement_jobs_owner_idempotency_key` — unique `(owner_id, idempotency_key)` | idempotent job creation |
| `ix_enhancement_jobs_active_heartbeat` — partial: `(status, heartbeat_at) WHERE status` is unfinished | stale-job recovery and queue depth scan a handful of rows, not the history |
| `media_assets (owner_id, created_at)` | an owner's uploads and storage quota |
| `ix_media_assets_pending_expiry` — partial: `(expires_at) WHERE purged_at IS NULL` | the retention sweep only looks at files that still exist |
| `guest_sessions (token_hash)` unique | session lookup on every authenticated request |
| `guest_sessions (owner_id)`, `guest_sessions (expires_at)` | cascade and expiry sweep |
| `job_events (job_id, id)` | a job's history in order |

## Transactions, idempotency and concurrency

All of this lives in [`backend/app/services/jobs.py`](../backend/app/services/jobs.py).
Service functions take a session and never commit; the caller wraps them in
`session_scope`, one transaction per operation. A state change and its
`job_events` row are therefore written together or not at all.

### Job state machine

```text
QUEUED ──> VALIDATING ──> PROCESSING ──> [ENCODING] ──> FINALIZING ──> COMPLETED
   │            │              │              │              │
   │            └──────────────┴──────────────┴──────────────┴──> FAILED
   │            └──────────────┴──────────────┴──────────────┴──> CANCELLED
   │            └──────────────┴──────────────┴──────────────┴──> QUEUED  (retry or recovery)
   └──> CANCELLED / FAILED
```

`TRANSITIONS` lists every legal move. COMPLETED is reachable only from
FINALIZING, where the output has been verified. Terminal states have no exits.
ENCODING is used by engines with a separate encode pass (the AI adapter); the
FFmpeg engine filters and encodes in one pass and goes straight from PROCESSING
to FINALIZING rather than reporting a stage it does not have.

### Conditional updates instead of long-held locks

Every state change goes through `transition()`, which validates the move and
then applies it as a conditional update:

```sql
UPDATE enhancement_jobs SET status = :target, ...
 WHERE id = :id AND status = :status_we_read [AND claim_token = :our_token]
```

If the row changed in the meantime the update matches nothing and the caller
gets `ClaimLost` or `ConcurrentUpdate`. No row lock is held while FFmpeg runs
for minutes.

- **Claiming.** `claim_job` is a single `UPDATE ... WHERE status = 'QUEUED'`.
  The database evaluates the predicate under the row's write lock, so of any
  number of workers racing for a job exactly one gets a claim token.
- **Fencing.** The claim token is required for every later update by that
  worker: heartbeats, stage changes, completion and failure. If a stalled
  worker's job is recovered and claimed by another worker, the first worker's
  token no longer matches and everything it tries is rejected. It cannot
  finalize, and it deletes the output it uploaded.
- **Completion** inserts the output asset and moves the job to COMPLETED in one
  transaction. If the claim was lost, the asset row is rolled back with it.

### Idempotency

- **Job creation.** The client sends an `Idempotency-Key`. Repeating the key
  returns the original job; reusing it for different parameters is a 409.
  Independently, a request for an upload that is already being processed with
  the same settings returns the job in flight. Both are backed by unique
  indexes, so two simultaneous identical requests cannot both insert: the loser
  catches the integrity error and returns the winner's row.
- **Worker retries.** Each attempt gets its own queue message
  (`<job id>-<attempt>`), enqueued with RQ's `unique` flag. A message delivered
  twice fails to claim the job and is a no-op. Attempts are counted in the row
  and bounded by `max_attempts`.

### Recovery

Running jobs heartbeat about once a second. `recover_stale_jobs` finds running
jobs whose heartbeat is older than `FORGE_STALE_JOB_SECONDS` and, conditional
on the heartbeat it observed, requeues them, fails them with `WORKER_LOST` if
no attempts remain, or cancels them if cancellation had been requested. QUEUED
jobs whose queue message was lost (for example Redis was restarted) are sent
again. Redis holds no state that cannot be rebuilt from the database.

## Access control

Every read and write is scoped by `owner_id`, taken from the session, never
from the request. A job or upload that belongs to someone else returns the same
404 as one that does not exist, so identifiers cannot be probed.

Media is served only through the API. A request is allowed if it carries the
owner's session cookie, or a signed URL: an HMAC over the asset id and an
expiry, issued only inside the owner's own job and upload responses and valid
for 15 to 30 minutes. This is the same model as an S3 presigned URL and exists
because `<video>` and download links cannot send custom headers.

## Retention and deletion

Default policy (conservative, configurable):

| What | Kept for | Setting |
| --- | --- | --- |
| Uploaded and processed files | 24 hours after creation | `FORGE_ASSET_RETENTION_HOURS` |
| Job, asset and event rows (metadata only) | 30 days after the files are gone | `FORGE_METADATA_RETENTION_DAYS` |
| Guest sessions | 30 days | `FORGE_SESSION_TTL_DAYS` |

Cleanup runs in every worker every ten minutes and on demand with
`python -m app.cli cleanup` ([`retention.py`](../backend/app/services/retention.py)).
The order of operations is what makes it safe:

1. **Files first.** For each expired asset the object is deleted from storage,
   and only then is `purged_at` set. A crash in between leaves a row pointing
   at a missing file, which the next run handles, because deleting a missing
   object is a no-op. The reverse order could orphan a private video in storage
   with nothing pointing to it. An original is never purged while an unfinished
   job still reads it.
2. **Rows later, children before parents.** Finished jobs whose files are all
   purged (their events cascade), then assets no job references, then expired
   sessions, then owners that own nothing.
3. **Orphans.** Objects in storage with no row (a crash between "store" and
   "commit") are removed once they are over an hour old, as are abandoned
   upload temp files and worker scratch directories.

Foreign-key behaviour on delete:

| From | To | On delete | Why |
| --- | --- | --- | --- |
| `guest_sessions.owner_id` | `owners` | CASCADE | a session is meaningless without its owner |
| `job_events.job_id` | `enhancement_jobs` | CASCADE | history belongs to the job |
| `media_assets.owner_id` | `owners` | RESTRICT | an owner cannot vanish while files exist |
| `enhancement_jobs.owner_id` | `owners` | RESTRICT | same |
| `enhancement_jobs.*_asset_id` | `media_assets` | RESTRICT | an asset row cannot be removed while a job refers to it |

When a user removes a job from the Dashboard it is hidden at once
(`deleted_at`), its output is expired immediately, and so is the original
unless another visible job still uses it. The files are purged in the same
request; the rows follow in the normal sweep.

## What is deliberately not stored

No names, emails, IP addresses or user agents. No payment, billing, credit,
wallet or token data, and no tables reserved for them: billing and `$FORGE` are
out of scope for this phase and will get their own schema when they are
designed. File names are kept only as a sanitised display name.

## Migrations

```bash
cd backend && .venv/bin/alembic upgrade head
```

- `0001` creates the whole schema. It is self-contained (no imports from the
  application), so it keeps describing that revision as the models evolve.
- `scripts/dev-backend.sh` and the `api` Compose service apply migrations on
  start.
- New revision: `alembic revision --autogenerate -m "..."`, then review the
  generated file. `alembic check` fails if the models and the migrations have
  drifted.

## Tests

[`backend/tests/test_db_integrity.py`](../backend/tests/test_db_integrity.py) and
[`test_migrations.py`](../backend/tests/test_migrations.py) write rows directly,
bypassing the service layer, to prove the database holds its own rules:

- invalid foreign keys: missing asset, missing owner, another owner's asset,
  wrong asset kind, an output shared by two jobs
- every CHECK constraint listed above
- duplicate requests: the partial unique index, idempotency keys, and eight
  concurrent identical requests producing exactly one job
- concurrent updates: twelve workers claiming one job, six finalizing at once,
  a stale worker's token rejected, cancel racing a claim
- ownership: reads, cancel and delete scoped to the owner
- migrations: upgrade to head matches the models with no drift, downgrade
  removes everything, history is linear

Run them against PostgreSQL, where concurrent writers really do contend:

```bash
cd backend && FORGE_TEST_DATABASE_URL=postgresql+psycopg://forge:forge_local_dev@localhost:5432/forge_test .venv/bin/python -m pytest
```


## Attempt history and replay keys

Revision 0003 exposes an internal SQL view, `processing_attempts`. Its ID is the claim event primary key. Each row links a job and attempt number to its worker, start and finish times, final stage, outcome and recorded metrics. Existing events populate the view immediately. The view uses the job event index and shares the retention of its underlying records.

Revision 0004 adds `job_request_aliases` for additional keys accepted while identical settings are already processing. A digest combines the fixed-width owner UUID and key. The primary key enforces uniqueness, and the indexed job foreign key cascades on deletion. The original key remains on the job for existing clients and records. Historical alternate keys were never recorded and cannot be reconstructed.

Apply migrations before rolling out writers. For 0002, inspect gameplay rows with scales outside (1, 2) and rehearse the constraint update with the deployment dataset. PostgreSQL constraint changes can block writers. SQLite uses a table rebuild. The upgrade rejects incompatible rows. Revision 0003 creates only a view, and 0004 creates an empty child table. Roll back application binaries before schema contraction. Keep 0004 during rollback once alternate keys have been accepted so their replay protection survives a forward deployment.
