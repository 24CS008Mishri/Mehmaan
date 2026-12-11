# MEHMAAN CORE Phase 0

Phase 0 adds a PostgreSQL schema for future learning and a local model artifact store. CORE stays disabled. The application has no writers for the new tables. VAANI, MAYA, Reception, Worker, and the simulator still use the existing PAL routes and state.

## Database and repository audit

- `app/api/pal/route.ts` handles authenticated reads, actions, and conversation turns. `lib/pal/access.ts` resolves actors, sessions, and demo scope. `lib/pal/conversation.ts` and `lib/operations.ts` produce or apply authorized changes through the existing PAL workflow.
- `lib/pal/database.ts` reads and writes one JSON document per scoped operation. PostgreSQL locks the state row for writes and commits or rolls back the transaction. SQLite uses an immediate transaction for writes and WAL journaling. Demo state lives in a browser-keyed `mehmaan_demo` row. The hotel uses its separate PAL state document. PostgreSQL remains preferred when configured. Unavailable PostgreSQL returns an error and never redirects writes to SQLite.
- Windows SQLite defaults to `.mehmaan/pal.sqlite`. Docker Compose mounts the named `mehmaan-data` volume at `/app/.mehmaan`. The Ubuntu ROS launcher requires SQLite because the local bridge uses it. The Vercel runtime requires PostgreSQL. Git ignores local environment files and database backups.

## Verified development database

- Both configured Neon connections reached the dashboard-confirmed `development` endpoint and `neondb`. The pooled and direct clients used verified TLS 1.3. The PostgreSQL backend reported version `18.7 (1a43115)`. Neon terminates the client connection at its proxy, so the backend's `pg_stat_ssl` flag and the client's TLS result describe different links. [Neon connection documentation](https://neon.com/docs/connect/connect-from-any-app)
- The read-only inspection found `public.mehmaan_demo` with text `id` and `payload` columns, and `public.mehmaan_pal_state` with integer `id` and text `payload` columns. After migration it also found the 13 CORE tables and `mehmaan_core.schema_migrations`. The migration ran only on the verified development endpoint.
- `pg_available_extensions` reported 92 available extensions. `plpgsql` was installed and `vector` 0.8.7 was available. Phase 0 uses structured JSONB memories.
- The SQLite online backup is at `.mehmaan/backups/pal-PtWbdw/pal.sqlite` in this checkout. The backup's full `PRAGMA integrity_check` returned `ok`. It contains the same table definitions as the source (`pal_state` and `mehmaan_demo`). No SQLite data was imported into Neon.

## Environment and commands

| Setting | Purpose |
| --- | --- |
| `PAL_DATABASE_URL` | Pooled runtime PostgreSQL URL. Leave empty for native SQLite or the Ubuntu ROS hotel. |
| `PAL_DATABASE_DIRECT_URL` | Direct Neon development connection used by the CORE migration command. Keep it out of the app deployment unless a deployment workflow explicitly needs it. |
| `PAL_DB_PATH` | Optional SQLite override. Defaults to `.mehmaan/pal.sqlite`. |
| `MEHMAAN_CORE_ENABLED` | Defaults to `false`. Validation accepts `true` or `false`. Future runtime integration will honor the setting. |
| `MEHMAAN_ARTIFACT_ROOT` | Defaults to `brain/artifacts`. Use a private persistent mount for deployed workers. |
| `CORE_TEST_POSTGRES_URL` | Optional URL for disposable loopback PostgreSQL only. CORE integration tests and app verification create fresh test databases and clean up those fixtures. |

Use `.env.local` for the Next.js development URLs and separate Vercel environment variables for the production app. The database tooling follows Next.js dotenv precedence. Set `NODE_ENV=production` to inspect a production configuration through the read-only check where authorized. The development migration command requires a direct hostname independently obtained from the Neon Console with **development** selected and pooling off. It validates the direct and paired pooled hostnames and the database name before connecting. Keep the migration role and credentials in the development environment. Production rollout requires separate authorization and branch-specific migration credentials.

```sh
npm run db:check
npm run db:check -- --development-host <console-confirmed-development-host>
npm run db:backup-sqlite
npm run db:migrate -- --development-host <console-confirmed-development-host>
npm run artifacts:init
npm run test:core
npm run verify:core -- --development-host <console-confirmed-development-host>
```

On Windows PowerShell use `npm.cmd`. Run `npm run build` before `verify:core`, or pass `--dev-server` to verify through Next development mode. Run `npm run verify:core` with `CORE_TEST_POSTGRES_URL` set to exercise session restart and demo isolation against the disposable app database. The development startup verification uses an invalid hotel cookie and makes SQLite unavailable, so authorization can reach its expected result only after the configured PostgreSQL lookup succeeds. It may run the existing idempotent PAL initializer.

The backup uses SQLite's online backup API against a read-only source connection. Keep the backup directory private and verify restores on copies. [Node.js SQLite backup API](https://nodejs.org/download/release/v22.19.0/docs/api/sqlite.html)

## Migration system

The SQL files in `brain/migrations` use consecutive four-digit versions. The runner normalizes CRLF to LF before computing SHA-256, acquires a transaction-scoped advisory lock, and verifies the ordered history before applying pending files. It commits schema changes and history together. Missing, reordered, or altered applied SQL fails the check. A failed run rolls back the transaction and releases the lock. Commit new migrations as new files. The CLI does not expose a production migration path.

The migration `0001_core_foundation.sql` created the `mehmaan_core` namespace, the schema below, and its scoped access policies. Its second run applied zero migrations.

## CORE schema

All 13 tables in `mehmaan_core` have `scope_kind` and `scope_id`. Scope kind is `hotel` or `demo`. IDs are UUIDs for new CORE entities. PAL actor, stay, guest, and turn references are opaque text when present. Timestamps use `timestamptz`. The storage domains constrain provenance, SHA-256 digests, scope keys, and structured JSON objects.

| Table | Identifiers and relationships | Data and constraints |
| --- | --- | --- |
| `brain_events` | `event_id`, `correlation_id`, optional same-scope and same-source `causation_id` | Optional actor and stay references, event type, occurrence time, provenance, schema version, redacted payload, and an idempotency key unique per scope and source. Real events require hotel scope. |
| `brain_outbox` | One row per event, scoped to its source event | Pending, processing, delivered, or failed. Records retry count, lease owner and expiry, next attempt, commit time, and delivery time. Processing requires both lease fields and delivery requires a delivery timestamp. |
| `brain_experiences` | `experience_id`, required source event, optional outcome event, dataset version, and simulation run | Learning task, features, feature schema version, provenance, labels, outcome, validation status, and creation time. Validated rows require labels and outcome. Source and outcome event links must match the experience provenance. |
| `brain_feedback` | `feedback_id`, at least one prediction, event, or PAL turn reference | Acceptance, rejection, or a correction with JSON details, validation status, source, and occurrence time. Prediction and event references must match source and scope. |
| `brain_memories` | `memory_id`, optional guest and evidence-event references | Memory type, source, structured content, supporting evidence, confidence, consent basis, review status, creation, update, and expiry. Guest-specific rows require hotel scope and expiry. |
| `brain_predictions` | `prediction_id`, required model version, optional same-source outcome event | Source, input features, eligible options, predicted output, uncertainty, baseline output, finite inference latency, and creation time. |
| `brain_datasets` | Scoped `dataset_id` and version, optional parent dataset version | SHA-256, explicit real, synthetic, simulated, and test sample counts, feature and label schemas, generator configuration and seed, split metadata, lineage, and creation time. Demo datasets cannot claim real samples. |
| `brain_training_runs` | `run_id`, required dataset version, optional candidate model version tied to the same run | Model task, algorithm, hyperparameters, seed, status, stage, progress from 0–100, start/end, and structured failure details. Successful runs require 100% progress. |
| `brain_models` | Scoped `model_id` and version, training run and matching dataset, optional predecessor version | Model task, algorithm, artifact URI and SHA-256, serializer, dependency metadata, evaluation metrics, status, and creation time. At most one active model per scoped task. |
| `brain_evaluations` | `evaluation_id`, required candidate and dataset versions, baseline model version or named baseline | Split, metrics, results, sample count, slice metrics, pass/fail checks, overall result, and evaluation time. |
| `brain_simulation_runs` | `simulation_id`, optional baseline and optimized model versions | Scenario configuration, seed, engine version, status, results, and creation, start, and end times. A successful run requires results. |
| `brain_mission_metrics` | `mission_id`, simulator reference for simulation data, robot and route references | Source, distance, queue delay, phase timestamps, completion time, interruption array, and outcome. Simulated missions require a simulation run, and only simulation rows can reference one. |
| `brain_governance_audit` | `audit_id`, authorized actor, model version or named resource | Action, reason, previous and new state, and occurrence time. |

Event lineage connects events, outbox entries, experiences, predictions, feedback, and memory evidence. Dataset versions feed training runs and evaluations. Training runs produce model versions that can reference earlier versions and supply predictions or simulation policies. The candidate link is deferred so a run and its model can be registered within one transaction. Composite foreign keys enforce scope and, where relevant, source. Indexes support scope/time reads, idempotency, causation, outbox work, training status, memory lookup and expiry, evaluations, missions, and governance.

## Isolation, provenance, and sensitive data

All business tables have forced row-level security with matching read and write conditions. A non-bypass runtime role sees rows only when both transaction-local settings `mehmaan.scope_kind` and `mehmaan.scope_id` match. Future writers must derive those values from authenticated PAL authorization, set them within each transaction, and use an explicitly granted non-owner role without `BYPASSRLS`. Migration and administrative roles are unsuitable for application queries. Guest-scoped memory also needs guest authorization in addition to the hotel-level policy.

Future event and dataset writers must allowlist fields and derive provenance server-side. Scope and foreign keys protect recorded provenance. Writers are responsible for validating and redacting JSON values. Exclude raw audio, secrets, payment details, and unnecessary personal data. Dataset builders must reconcile counts and split manifests against validated experiences. No ingestion or training job runs in Phase 0.

## Semantic memory and model artifacts

After selecting an embedding model, add a separate migration for the `vector` extension and a scoped embedding table referencing a memory, embedding model version, and source content checksum. Set dimensions from the model, choose the similarity operator from its specification, then evaluate indexing and scoped retrieval before enabling either. Changing models can add a separate embedding version and backfill from eligible structured memory. [Neon pgvector documentation](https://neon.com/docs/extensions/pgvector)

The local artifact store initializes `intent`, `recommendation`, `demand`, `robot_eta`, `anomaly`, and `dispatch` under the configured root. An artifact is keyed by task, model UUID, and positive version. Publishing uses an atomic same-filesystem hard link. An identical retry succeeds and a different payload under the same version is rejected. Reads verify SHA-256 against the registry. The `ArtifactStore` interface permits a future object store using conditional creation and immutable keys. Register the URI, checksum, serializer, dependency metadata, dataset and training lineage in `brain_models`. Default artifact and generated dataset directories are excluded from Git and the Docker context. No trained model or dataset was generated.

## Verification and remaining deployment work

- Seven CORE tests passed with disposable local PostgreSQL, covering configuration, adapter behavior, SQLite persistence, PostgreSQL unavailability, concurrent and repeatable migration, checksum drift, scope and provenance constraints, model uniqueness, and artifact integrity.
- Read-only Neon checks verified both URLs and all expected tables. SQLite online backup verification passed.
- The production build passed with a single Next.js build worker on Windows. The built application connected to the Neon development database with SQLite disabled. A separate disposable PostgreSQL check confirmed that a demo session survived a Next.js process restart and remained isolated from a new session.
- All 148 PAL tests passed with one Vitest worker. Type checking passed. ESLint passed with the Git-ignored `.github/modernize/.runtime` directory excluded. Plain lint reports four warnings in that local tooling directory.
- The authenticated Worker browser verifier passed guest invites, mocked welcome and checkout emails, room switching, checkout, delivery preview access, and Worker claims.
- The browser PAL verifier reached the fleet view after exercising guest and staff workflows, then timed out waiting for the replay canvas to expose its initial pose. A separate check on the public preview confirmed WebGL2 and a visible canvas, with the pose attribute still empty. Replay playback remains unverified.
- Before enabling future runtime work, provision a non-bypass PostgreSQL role, implement authenticated scope assignment and payload validation, and mount private persistent artifact storage accessible to the workers. ROS continues to use its existing local SQLite database.
