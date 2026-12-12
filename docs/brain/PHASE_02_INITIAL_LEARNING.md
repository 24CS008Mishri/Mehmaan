# MEHMAAN CORE Phase 2

The Training Laboratory generates synthetic hotel datasets, queues CPU training, and exposes evaluation and approval to development staff. Brain Evolution reads the same registry and evaluation tables. The Neural Overview receives scoped training and inference activity through the Phase 1 event stream.

## Run locally

Use Python 3.12 or newer, the repository's Node version and a verified Neon development branch. Use the existing Phase 0.5 runtime-role provisioning instructions and keep both PostgreSQL connections in ignored environment files.

```powershell
npm.cmd ci
py -3.13 -m venv .mehmaan/core-python
.mehmaan/core-python/Scripts/python.exe -m pip install -r brain/requirements.txt
npm.cmd run db:migrate -- --development-host <direct-development-host>
npm.cmd run dev:core -- <direct-development-host>
```

On Linux, use `npm`, `python3 -m venv` and `.mehmaan/core-python/bin/python`. On Windows, the build can run with `CIRCLE_NODE_TOTAL=2` on a constrained machine. To serve an existing build, run `npm.cmd run build`, then `npm.cmd run dev:core -- <direct-development-host> --built`. The launcher starts Next.js, the loopback CORE API, the experience worker and the separate training worker.

Sign in as Reception at `http://127.0.0.1:3000/login` and open `/core/training`. To reproduce the initial run, use the Smoke profile, 24 rooms, 90 virtual days, 0.72 occupancy, 1.6 orders per occupied room, seed 42, Mixed challenges, and equal language weights. Generate the dataset, train all four families, then approve and activate passing candidates. The browser verification command is `npm.cmd run verify:core:phase2 -- <direct-development-host>`. Use `--api-only` to exercise the same jobs through the staff API, `--screenshots` to render a saved run, and `--api-only --reload` after restarting the local services to compare persisted predictions. Verification outputs stay under `.mehmaan/phase2-evidence/`.

## Generator and feature contracts

`brain/learning/datasets.py` defines generator 1, schema 1, room occupancy and order volume, weekday and seasonal variation, inventory stockouts, staff and robot availability, simulated complaints and amendments, and eligible recommendation exposures with explicit outcomes. Work is organized into virtual hotel days. Configuration and source metadata accompany the snapshot. Profiles enforce bounded rooms, duration and observations per day. The PAL catalog and parser contracts are checked locally. Safety probes are kept outside fitting and ordinary test folds.

| Family | Version 1 features | Label and split |
| --- | --- | --- |
| Intent | Short synthetic utterance | One of five PAL intent classes. English, Hindi, Gujarati and Hinglish templates are partitioned by family, with cross-split duplicate text rejected. |
| Recommendation | Hour, item, persona, price, stock, preference flag and recent orders | Explicit synthetic acceptance or rejection for an eligible exposure. Virtual profiles and day ranges are held apart. |
| Demand | SKU, weekday, occupancy, scenario, trailing seven-day mean and same day last week | Next requested units. Consumption and unmet units are recorded separately. Train, validation and test are forward in time. |
| Anomaly | Units, wastage, delay, count gap, staff and robot availability | Injected or routine operation. Complete virtual days are assigned to independent splits. |

Within each task, preprocessing fits on the training rows. Manual evaluation checks the fixed artifact against validation rows. The original independent test evaluation gates activation. ETA, dispatch and mission anomaly are versioned feature and outcome contracts awaiting measured robotics data.

## Persisted initial run

Dataset ID `029e9443-332d-4805-a145-74b96bc2503c`, version 1. The SHA-256 is `a383002075240dcd212891ce3da0b5c15a44777bd7d31635e9ab699fe646bb69`. The generator produced 12,732 synthetic samples with zero validation errors and seven separate safety probes.

| Family | Train | Validation | Test | Total |
| --- | ---: | ---: | ---: | ---: |
| Multilingual intent | 528 | 176 | 176 | 880 |
| Guest recommendation | 3,968 | 896 | 896 | 5,760 |
| Inventory demand | 220 | 56 | 56 | 332 |
| Operational anomaly | 3,968 | 896 | 896 | 5,760 |

| Family and version | Algorithm | Held-out metric | Candidate | Baseline | Fit time | Artifact bytes |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| Intent v1 | Character TF-IDF and logistic regression | Macro F1 | 0.8354 | 0.1333 | 0.0689 s | 75,198 |
| Recommendation v1 | Random forest classifier | Average precision | 0.8315 | 0.5637 | 0.3526 s | 571,649 |
| Demand v1 | Random forest regressor | MAE in units | 1.9447 | 2.0995 | 0.0594 s | 77,933 |
| Anomaly v1 | Balanced random forest classifier | F1 | 0.9387 | 0.8114 | 0.2433 s | 170,808 |

Baselines are the repository's PAL deterministic parser, training-only item popularity, a trailing seven-day mean, and fixed operational thresholds. Intent accuracy was 84.09% with five of seven safety probes abstaining at the 0.55 confidence gate. Recommendation accuracy was 74.67%. Demand WAPE was 22.83%, with mean forecast bias of +1.0958 units. WAPE is unavailable for zero total observed units. Anomaly precision was 96.23%. Each model passed its gate, received separate staff approval and activation, and returned a synthetic prediction. Fit timings exclude artifact publication, Neon round trips and the baseline evaluation.

## Jobs, registry and storage

Next.js authenticates the staff session and proxies scoped requests to FastAPI. Migration 0004 adds forced RLS on `training_jobs` and a narrow synthetic event publisher. Workers submit and claim jobs under a scope lock. Each scope permits three outstanding jobs, one running lease and eight new submissions per minute. Expired jobs can be retried up to three attempts. Cancellation takes effect at a safe boundary. Job polling displays persisted stages, completed work and sanitized errors.

PostgreSQL stores the dataset manifest, training runs, evaluation metrics, model versions, promotion audit and prediction metadata. Full snapshots live under `.mehmaan/training-datasets/` and model artifacts under the configured private root. Publication checks that an existing key contains identical bytes. Reads verify the registered digest and dependency versions before loading joblib. Both runtimes use the same artifact key and SHA-256 contract. Keep joblib files and the artifact root restricted to the trusted training runtime. [Scikit-learn model persistence](https://scikit-learn.org/stable/model_persistence.html)

A passing test result produces a candidate. Explicit approval precedes activation. Activation atomically retires the former active version and saves its pointer for rollback. A failed gate produces a rejected version. Inference uses the active artifact, can fall back to a compatible retired predecessor, and can use task-specific deterministic behavior when eligible artifacts are unavailable.

## API and user interface

| Staff path | Method | Purpose |
| --- | --- | --- |
| `/api/core/lab` | GET | Scoped datasets, jobs, model versions, reports and observed latency |
| `/api/core/lab/jobs` | POST | Submit a dataset, train or evaluation job with a UUID idempotency key |
| `/api/core/lab/cancel` | POST | Cancel a queued job or request cancellation of a running job |
| `/api/core/lab/models` | POST | Approve, activate, reject or roll back an identified version |
| `/api/core/lab/predict` | POST | Accept schema 1 features and return and record synthetic prediction metadata |

The mutation proxy requires JSON, a same-origin request and a staff session. PostgreSQL grants target the restricted runtime role, and scopes are set per transaction. The inference endpoint checks feature keys and bounds. Recommendation preview enforces stock and catalog prices. It is isolated from live order execution and guest profile retrieval. Intent prediction logs contain text length and schema. Activity signals include synthetic provenance and correlation IDs.

Training Lab uses an instanced room model, orbit/zoom, floor and room selectors, and a reset camera. Its pipeline follows persisted start, generation, validation, feature, training, evaluation and publication stages. Transitions drive bounded animations. Native room and stage controls are also available as a 2D fallback. Brain Evolution reads candidate metrics, confusion matrices, forecast comparisons and registry history. Learning and Prediction events light their respective Neural Overview modules.

## Verification and limits

- Next.js build and TypeScript checked successfully. The CORE and PAL Vitest run passed 162 tests including disposable PostgreSQL. Eight Python tests passed. The hotel-mode fixture verified guest ordering, a single committed inventory movement, provenance, and restart persistence.
- The initial development run verified scoped staff access, approval before activation, all four predictions, and persisted training and prediction events. The Node artifact reader verified Python-written files. All four model IDs, versions and output values matched after the services restarted.
- An isolated browser demo session generated the same 12,732 records with the same SHA-256, trained all four families, completed staff approval and activation in the UI, and verified inference and the Neural Overview activity feed. The PostgreSQL fixture exercised queue limits, cross-scope isolation, lease recovery and cancellation.
- The browser observed genuine Learning and Prediction pulses on the Neural Overview canvas. A manual validation job added an evaluation-history entry and preserved the original test gate. The browser also checked 3D cleanup on navigation and the mobile floor and room selectors with WebGL disabled.
- The first intent model covers five intent classes and seven safety probes. PAL remains authoritative for slots, emergencies, dietary rules and permission checks. Simulated recommendations use exposure eligibility and have no connection to real guest preferences.
- Synthetic day and template diversity is limited. The metrics apply to generated data. Real evidence selection, richer temporal and language coverage, measured calibration, and operational pilots belong to a subsequent phase.
- Model artifacts are local to the training machine. A teammate needs access to the same trusted files or can generate a new scoped dataset and artifacts. The registry is shared through the development database.

## Application screenshots

[Training Laboratory](../../.mehmaan/phase2-evidence/training.png) and [Brain Evolution](../../.mehmaan/phase2-evidence/evolution.png) show the development run. The Playwright verifier captures these files locally.
