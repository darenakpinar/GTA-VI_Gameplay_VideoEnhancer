# FORGE backend audit, 21 November 2026

The later [guest and holder access audit](ACCESS_AUDIT.md) supersedes the media authorization and wallet details in this earlier review.


## Phase 1 baseline

This audit includes the uncommitted gameplay pipeline and Model Lab on the phase-2-backend checkout. The earlier architecture overview describes the CPU-only release in several places.

| Caller | Dependency and contract |
| --- | --- |
| Gameplay and Standard Studios, Dashboard | JobStore → EnhancementApi → credentialed FastAPI requests when NEXT_PUBLIC_FORGE_API_URL is configured. The separate browser demo simulates progress. Live history hydrates the store and polling resumes for active jobs. TypeScript wire shapes are handwritten alongside Pydantic schemas. |
| Browser upload | POST /api/v1/uploads streams a bounded multipart body to scratch. FFprobe validates the actual file before private local or S3 storage and SQL registration. GET /uploads and /uploads/{id} return owner metadata. GET or HEAD /uploads/{id}/content authorizes the guest or a time-limited signature. |
| Browser jobs | POST /api/v1/jobs accepts an upload, engine, preset, scale and optional idempotency header. GET collection/detail, POST cancel, DELETE detail and GET/HEAD download cover history, lifecycle and delivery. Both history lists stop at 100. |
| FastAPI | SQLAlchemy sessions → PostgreSQL in Compose or SQLite locally. Redis provides RQ transport, expiring worker advertisements and fixed-window limits. Rate limits fail open during outages. /health/live, /health and /engines provide liveness, dependency readiness and capabilities. |
| Worker | RQ → DB conditional claim → staged object → engine → verified private output → fenced completion. Maintenance reclaims stale heartbeats, republishes waiting jobs and sweeps expired/orphan files. Running FFmpeg and GPU work uses scratch space outside the transaction. |
| Gameplay engine | Qualified geometry queues → independently deployed native interpolation worker. Admission checks published profiles and worker-side readiness. RIFE tooling and NVDEC/NVENC paths exist. A qualified deployment, 120 FPS, Maxine and Real-ESRGAN cannot be inferred from their presence in design documents. API upload defaults still limit input to 720p, 30 seconds and 300 MiB. |
| Model Lab, pricing, ecosystem | Lab actors and activity counts come from scene data. Pricing and token content have no billing service. There is no account provider, credit ledger, training scheduler or behavioral tracking service. |

### Schema and transaction boundaries

Alembic 0001 establishes owners, guest_sessions, media_assets, enhancement_jobs and job_events. Revision 0002 changes the scale constraint for gameplay. Owners are stable principals. Guest sessions store token digests. Asset rows describe verified bytes, including expiry and purge tombstones. Composite foreign keys enforce both ownership and asset kind. One original can feed many jobs. Each completed job references one unique processed asset. RESTRICT preserves referenced assets, while deleting a job cascades its events.

The per-owner idempotency constraint and partial active-request index protect duplicate inserts. Owner/time indexes support history. Partial expiry and heartbeat indexes support cleanup. Input and event indexes support reuse checks and ordered history. Stage, completion, progress and attempt-count checks already exist. Attempt number and worker are recorded at each transition. The current UUID claim fences writes, but is cleared after completion. There is no durable deployment registry. Qualification manifests own the model configuration today.

Job plus creation event, claim plus transition event, and verified output row plus terminal event each commit together. Storage PUT and queue publication are separate effects. Storage failures rely on cleanup and reconciliation. The QUEUED row already provides a durable dispatch intent, so a second outbox table for the same work would duplicate state.

### Findings and sequencing

1. **Dispatch and attempts.** A lost Redis acknowledgement after successful enqueue currently allows the API to fail an already claimed job. RQ message names include the attempt number but the task passes only a job ID. A redelivery after release can claim a newer retry early. Preserve the queued intent on ambiguous publish, bind the generation to the claim and test both windows.
2. **Admission and connections.** Different settings can pass the same active-job count concurrently. Upload quota checks exclude the arriving bytes. A request-scoped authentication session can stay open through large uploads and downloads. Serialize admissions for one owner in a short transaction, recheck measured bytes at registration and separate identity resolution from request I/O.
3. **Migration safety.** 0002 narrows allowable legacy gameplay scales as well as expanding to 1×. Preflight existing values before DDL. Downgrading with native-resolution exports requires forward recovery or an earlier snapshot. Exercise upgrades with populated rows in a disposable database.
4. **Routing.** Keep qualified profiles and engine interfaces. Centralize admission checks now embedded in the HTTP endpoint. Reuse measured capacity before claiming. Introduce a persistent model registry when deployment management needs its own writes.
5. **Redis and performance.** Keep RQ, TTL advertisements and distributed rate limits. History joins assets and batches stopped stages. Each worker scans the entire waiting set during recovery, while orphan cleanup checks one key per SQL query. Measure representative PostgreSQL plans before adding indexes. Benchmark worker-count amplification separately from API latency.
6. **UI.** Keep polling and signed downloads. Give history a stable cursor and distinguish simulated Model Lab activity from aggregate worker status. Reconcile the earlier CPU-only architecture text with the current branch.
7. **Telemetry.** Correlate request IDs with persisted job IDs and attempt numbers. Keep detailed worker stderr outside durable lifecycle events. Introduce a small opt-in behavioral taxonomy only with a retention/deletion policy and production consent review.
8. **Validation and deployment.** pytest uses FFmpeg, SQLite and fakeredis by default. Optional PostgreSQL migration fixtures drop the public schema and require an isolated test database. Vitest covers API mapping and demo behavior. Playwright exercises the live Studio. Compose runs PostgreSQL, Redis and optional S3/API/worker profiles. No checked-in GitHub Actions workflow was found. Keep schema rollout ahead of workers and API writers. Real GPU qualification requires the target card, approved model artifacts and a reviewed reference export.

## Implemented after the audit

| Phase | Change and verification |
| --- | --- |
| 2 · Integrity | Alembic 0003 projects physical attempts from their claim and closing events. Revision 0004 retains alternate idempotency keys accepted for an in-flight job. No data backfill is needed. The migration tests exercise populated upgrades and an attempt followed by a retry. |
| 3 · Transactions | Owner-row locks serialize admission and measured storage quota checks, including outputs. SQLite acquires its writer lock before reading totals. New job and creation event commit before dispatch. Ambiguous queue acknowledgements leave the durable job recoverable. Claims check RQ generation and retry eligibility. A committed cancellation fences retry and output publication. An uncertain SQL commit caused by a lost connection defers object deletion to reconciliation. |
| 4 · Routing | Admission policy resolves engine and qualified source geometry outside the endpoint. Capability checks happen before the SQL transaction. CPU, generic restoration and qualified gameplay workers subscribe to separate queues. Deploy capable workers before routing new generic AI jobs. Drain old shared-queue AI deliveries during rollout. |
| 5 · Redis and SQL | Worker registry and limits keep their TTLs. Idle blocking dequeue uses its own connection pool. Orphan cleanup checks up to 250 storage references per SELECT. The lab reads expiring advertisements directly. A registry outage yields unknown availability. |
| 6 · Frontend | Dashboard history accepts an owner-scoped cursor with a stable UUID tiebreaker. Existing list callers receive the first 100 items. Lab shows the connected worker count alongside its simulation. Studio accepts higher resolutions when advertised by the backend within its configured upload limits. Raise the backend long/short-edge limits on both API and workers for qualified high-resolution deployments. 2× gameplay export is available for 720p. |
| 7 · Usage and diagnostics | From the backend run `python -m app.cli usage` for seven days of retained uploads, distinct uploading owners and job submissions grouped by engine and current state. The versioned report uses existing operational timestamps. Deletion and retention reduce historical totals. The report emits no owner IDs, filenames or session identifiers. HTTP responses carry X-Request-ID, linked to job creation, RQ generation, worker attempt, storage staging and completion via job ID. Failure events store bounded classification fields. |
| 8 · Validation | Disposable PostgreSQL schemas isolate tests, including schema downgrade tests. Browser integration uses a private Redis instance, FFmpeg and scratch storage. The NVIDIA adapter test uses a fixture executable. Card-specific qualification and visual review still require the target hardware. |

A PostgreSQL 16 probe used 10,000 synthetic finished jobs distributed across 40 owners. The first-page ID query read eight shared buffers and returned 100 rows in 0.110 ms with a top-N sort. This measures a warm database query, excluding serialization and network latency. Existing indexes served the tested distribution.

The usage command reads operational records on demand. Page-level tracking, analytics cookies and behavioral exports require a separate purpose, retention period and assessment for the deployment jurisdiction. The European Commission describes consent and withdrawal for its own first-party analytics implementation. [Europa Analytics](https://commission.europa.eu/europa-analytics_en)

### Verification results

- PostgreSQL 16 and SeaweedFS passed all 152 backend tests. The SQLite/local-storage run passed 150 and skipped the two S3-only tests. The backend suite uses fakeredis for deterministic queue failure injection.
- Eight Chromium tests passed against a live FastAPI, Redis/RQ and FFmpeg worker. The gameplay browser test mocks worker availability and submission. Separate API tests exercise a fixture rendering executable.
- All 71 frontend unit tests passed. TypeScript, ESLint and backend Ruff checks passed.
- The portable C++ reader and FFmpeg passed 12 interoperability and worker tests. The real-weight parity test skipped because the pinned model release and reference checkout were unavailable. CUDA inference, throughput and production GPU cost require hardware qualification.
