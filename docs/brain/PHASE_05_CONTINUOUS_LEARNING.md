# Phase 5 — Continuous learning and AI governance

## Evidence policy

The worker applies eligibility policy 1. Automatic fitting currently accepts explicit synthetic recommendation feedback in its authenticated development demo scope. A record must stem from a delivered exposure tied to a compatible prediction with an accepted or rejected answer. The worker checks source, feature names, types, catalog price, positive stock and bounded quantities. It excludes conflicting labels and deduplicates equal feature vectors. It also excludes training examples with exact feature matches in the benchmark’s validation or test folds. The input window is 24 hours and the review is bounded to 150 recent qualifying source records.

| Evidence | Treatment |
| --- | --- |
| Synthetic bootstrap benchmark | Existing independent folds remain immutable. The four specialized model families retain their existing evaluation contracts. |
| Synthetic recommendation feedback | Eligible for a development candidate after policy checks and the per-label threshold. |
| Real VAANI preferences and conversations | Stay privacy applies. General model fitting excludes these records. A correction’s phrase digest supports the existing exact correction mechanism. It supplies no reusable utterance. |
| Hotel inventory allocations | Staff-reconciled, complete uncensored days support shadow prediction evaluation. Quote counts are separate and record only identified SKU requests at the PAL quote boundary. Multiple quotes can refer to a single eventual order. |
| Real anomaly reviews and housekeeping | PAL retains reviewed decisions and completion timestamps. New cleaning jobs capture the current floor cleaning queue and claim time. Staffing and robot availability at the time of each reviewed anomaly remain unavailable. |
| Simulation, test fixtures and pending labels | Excluded from hotel fitting. Controlled demo feedback belongs to an isolated disposable benchmark. |

VAANI checkout and withdrawal continue to remove the applicable private memory. The fitting pipeline reads only minimized synthetic feature and label pairs. Dataset lineage lists its parent and counts. Hosted private artifacts and snapshots require protected access. A future eligible personal corpus would need an explicit use basis, version-level revocation, quarantine and replacement evaluation.

## Outcome tracking

Reception can confirm a reconciled allocation day in Predictive Operations. The server constructs the observation from the authoritative PAL inventory ledger. Unknown opening balance, incomplete dates, zero-stock movements and a recorded short quote make a day ineligible. The append uses the PAL transaction. The worker joins the event to eligible shadow predictions using scope, SKU and operational target date. The forecast must predate the completed day boundary and its evidence timestamp. Repeated submissions with the same label reuse the same revision. Late changes use a new evidence event and leave prior observations intact. Monitoring counts the latest revision once per forecast.

The current label is **recorded allocations**. Requested quotes, inventory allocations, returns, releases from amendments, count corrections and wastage stay distinct. Fulfilled orders and cancelled orders retain their original records. Coverage of all unmet demand and reliable staff availability are still open measurements. Phase 5 uses allocation MAE to describe shadow performance for this label only.

## Scheduler, evaluation and registry

The existing training worker scans authorized scopes. The service environment must enable development scheduling and staff must resume scheduling per demo scope. Each enabled scope is checked about every 30 seconds in the absence of worker load. Defaults require six distinct accepts, six rejects and six new examples. The six-per-class threshold starts a small controlled validation, while the independent benchmark gate remains authoritative. The default cooldown is one hour. Scoped advisory locking, a fingerprint of eligible evidence, existing leases and a single active job per scope keep submission and execution bounded. A pause blocks new automatic jobs. Existing job cancellation remains available in the Training Laboratory.

An automatic job pins eligible example IDs, revalidates the evidence at execution, and writes a new immutable dataset with a parent foreign key, exact fold counts and policy evidence. Feedback enters the training fold only. The candidate is compared to the deterministic baseline and the active recommendation model on the same untouched synthetic test fold. A candidate that misses either gate remains rejected. Approval and activation are separate staff actions. Approval verifies the registered artifact and a passing independent evaluation for its dataset. Activation switches the active version under the existing registry lock. Rollback verifies the preceding artifact and appends an audit record.

The registry exposes versions, status, test results, fit duration, latency and artifacts. Operational monitoring reports labeled forecast coverage, latency, allocation MAE and WAPE over 30 days. SKU-frequency drift compares two 15-day windows. Each requires 30 predictions for total variation distance. The significance result additionally requires expected cell counts of at least five. A change in SKU mix describes inputs, and measured error requires labels. Drift does not change the active model.

## Artifact storage and PAL access

The default private filesystem remains compatible with existing artifacts. An optional protected mounted filesystem shares immutable signed objects across machines, with private caches. Use a mount supporting atomic same-directory hard links. Runtime mounts should have read-only storage permissions, and training writers need create permission. Keep the independently provisioned HMAC key in a secret manager, with the same value available to trusted readers and publishers. A matching registry checksum alone cannot introduce bytes into this backend. Loading requires the protected namespace, valid publisher signature, registered digest and compatible runtime dependencies. Use a separate mount and key for test or development trust domains. A deployment that requires asymmetric publisher separation or an S3 API needs a further signing or storage adapter. The tested adapter uses a disposable private mount and a separate clean runtime cache. Hosted availability remains pending.

PAL can use a dedicated preinitialized login with state table access and the approved schema functions. Initialize the two PAL state rows with the existing development startup before switching credentials, create a dedicated PostgreSQL login such as `mehmaan_pal_app` with `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS` and no membership grants, and run the grant command against the confirmed development host. Set its secret through the database administrator. Preserve the direct migration credential separately. The role verifier checks for schema creation, private CORE table and model-registry privileges before accepting the grant.

## Governance and recovery

AI Governance shows model decisions, validation controls, data eligibility, scoped audit history and failed memory cleanup. Recovery accepts a terminal job ID only when the corresponding closed-stay marker exists. It resets the existing outbox entry, preserving its original evidence and marker. Recovery attempts are recorded in the governance audit, and the existing worker appends actual completion. Automatic training controls are independent of privacy cleanup.

Brain Evolution uses recorded models and predecessor links in its Three.js scene. Staff can orbit, zoom, focus and filter the model history. The version list and evidence panel remain keyboard-accessible without WebGL. Selection exposes the training run, dataset parent and evaluation. The Neural Overview receives actual scoped eligibility, scheduling, dataset, training, outcome and recovery events.

## Startup and isolated verification

```powershell
npm.cmd run db:migrate -- --development-host <verified-development-host>
$env:MEHMAAN_CONTINUOUS_LEARNING = 'development'
npm.cmd run dev:core -- <verified-development-host>
```

For the dedicated PAL credential, run the following as the development migration administrator after creating the login and initializing PAL state. Configure the restricted pooled URL in `PAL_DATABASE_URL` and set `PAL_PREINITIALIZED=1` for the application.

```powershell
node tooling/database.mjs grant-pal-runtime --development-host <verified-development-host> --role mehmaan_pal_app
```

Use the isolated local PostgreSQL test cluster for verification.

```powershell
$env:CORE_TEST_POSTGRES_URL = 'postgresql://phase3admin@127.0.0.1:55443/postgres'
$env:CORE_PYTHON = (Resolve-Path .mehmaan/core-python/Scripts/python.exe).Path
$env:OPENBLAS_NUM_THREADS = '1'
npm.cmd run build
node tooling/verify-core-phase3.mjs --phase5
npm.cmd run verify:core:hotel
npm.cmd run verify:pal
node tooling/verify-worker-flow.mjs
npm.cmd run verify:talk
npx.cmd vitest run --maxWorkers 1
& $env:CORE_PYTHON -m unittest brain.learning.test_continuous brain.learning.test_learning brain.tests.test_hotel_layout brain.tests.test_experiences brain.tests.test_memory
npm.cmd run typecheck
npm.cmd run lint -- --ignore-pattern '.mehmaan/**' --ignore-pattern '.github/modernize/.runtime/**'
```

## Phase 6 boundaries

The development loop supplies comparison and rollback evidence for future operational trials. Real-world accuracy, a representative consented multilingual corpus, reliable observation of unmet demand, task assignment experiments, external drift assessment and hosted artifact access remain separate validation work.

Automatic scheduling currently uses label coverage and newly eligible recommendation examples. Staff can queue an evaluation from Governance. Calendar-triggered evaluations, performance- or drift-triggered retraining, operational candidate training for the other three families and a hosted object API remain open.

## Changed files

| Area | Implementation |
| --- | --- |
| Durable schema, scheduler and staff controls | `brain/migrations/0009_continuous_learning.sql`, `brain/learning/continuous.py`, `brain/learning/governance.py`, `brain/learning/worker.py`, `brain/main.py` |
| Eligibility, benchmarking and model artifacts | `brain/memory/dataset_adapter.py`, `brain/learning/api.py`, `brain/learning/models.py`, `brain/learning/registry.py`, `brain/learning/storage.py` |
| PAL signals and restricted login | `app/api/pal/route.ts`, `lib/pal/conversation.ts`, `lib/pal/database.ts`, `lib/intelligence/events.ts`, `lib/intelligence/operations.ts`, `lib/hotel/lifecycle.ts`, `tooling/pal-runtime.mjs`, `tooling/core-runtime.mjs`, `tooling/database.mjs`, `.env.example` |
| Governance, lineage and reconciliation | `app/api/core/[...endpoint]/route.ts`, `front-desk/intelligence/Dashboard.tsx`, `front-desk/intelligence/training/`, `front-desk/intelligence/operations/Operations.tsx` |
| Verification | `brain/learning/test_continuous.py`, `tooling/verify-core-phase3.mjs` |

## Isolated PostgreSQL results

The final isolated API run started with insufficient feedback, then collected seven accepted and seven rejected explicit synthetic samples. The scheduler submitted one job. The candidate’s recommendation training fold contained 3,982 samples and the held-out test fold contained 896. Fit took 0.4219 seconds. The fixture verified both the manifest and SHA-256 of the child snapshot against the registry after correcting the dataset checksum write.

| Version or reference | Held-out average precision | Decision |
| --- | ---: | --- |
| Deterministic baseline | 0.5637 | Reference |
| Recommendation v1 | 0.8315 | Active comparator |
| Automatic recommendation v2 | 0.8294 | Rejected by the active-model gate |
| Independent candidate v3 | 0.8315 | Explicitly approved and activated, then rolled back to v1 |

The controlled inventory fixture linked a persisted 8.86-unit model prediction to 18 measured allocation units. It exercised the passage of time by shifting the forecast date and timestamp inside the disposable database. The error was 9.14 units and the identical reconciliation left coverage at one of one. The same fixture recovered a failed cleanup with its original event ID. The dedicated PAL login preserved checkout and readiness while PostgreSQL denied direct private-memory and audit writes. [Machine-readable API evidence](../../.mehmaan/phase3-evidence/mehmaan_core_test_508a274c0340ed22/results.json)

A separate isolated PostgreSQL and Chrome run recovered a leased evaluation on its second attempt, selected the candidate through the model lineage inspector and used the keyboard version list with WebGL disabled. Its v2 score was 0.8279. This earlier capture preceded the deterministic ordering change for feedback rows. Earlier Chrome captures hit a Windows screenshot resource error. The capture retry used in-process graphics and a bounded viewport. [Browser results](../../.mehmaan/phase3-evidence/mehmaan_core_test_1294f13c1dd117e5/results.json) · [Brain Evolution](../../.mehmaan/phase3-evidence/mehmaan_core_test_1294f13c1dd117e5/brain-evolution.png) · [Model comparison](../../.mehmaan/phase3-evidence/mehmaan_core_test_1294f13c1dd117e5/model-comparison.png) · [AI Governance](../../.mehmaan/phase3-evidence/mehmaan_core_test_1294f13c1dd117e5/ai-governance.png) · [Neural Overview](../../.mehmaan/phase3-evidence/mehmaan_core_test_1294f13c1dd117e5/continuous-learning-activity.png) · [Accessible fallback](../../.mehmaan/phase3-evidence/mehmaan_core_test_1294f13c1dd117e5/brain-evolution-fallback.png)

Verification passed 322 TypeScript tests and 15 Python tests. The Python suite trained a real model, loaded it from a clean cache, compared inference, and rejected missing, unsigned and mismatched artifacts. The authenticated PostgreSQL hotel check, PAL browser demo, Worker Assistant, mocked voice and Room 102 replay passed. One retry encountered Windows memory pressure, a PostgreSQL recovery interval and a PAL browser timeout. The isolated rerun passed the PostgreSQL checks and PAL browser demo. Repository-source lint caught a synchronous effect callback in Governance. The callback now starts on the next tick. Lint, type checking and the production build passed on the final run.
