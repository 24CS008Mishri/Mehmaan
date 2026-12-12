# MEHMAAN CORE Phase 1

CORE records selected authorized PAL actions and processes their evidence. Reception can inspect the scoped activity and its corresponding signals at `/core`.

## Local startup on Windows

Run commands from the repository root. Use the independently confirmed direct development hostname in place of `<development-host>`. The existing Neon runtime credential is read from the private Phase 0.5 location, or from server environment variable `MEHMAAN_CORE_DATABASE_URL`.

```powershell
npm.cmd ci
python -m venv .mehmaan/core-python
& .mehmaan/core-python/Scripts/python.exe -m pip install -r brain/requirements.txt
npm.cmd run db:migrate -- --development-host <development-host>
npm.cmd run build
npm.cmd run verify:core:phase1 -- <development-host>
```

The verification command generates a temporary service token and isolates its own browser demo scope. It starts Next.js on port 3050 and the Python API on 8052, then shuts down those processes and the worker. It preserves the evidence and test events for inspection.

For interactive development, `npm.cmd run dev:core -- <development-host>` starts all three processes with a shared, temporary service token. Open `http://127.0.0.1:3000/login` and enter the staff dashboard. Use Ctrl+C to stop the process group.

To start each process separately, set these environment variables in their parent shell. Use the same private service token for Next.js and Python.

```powershell
$env:MEHMAAN_CORE_ENABLED = 'true'
$env:MEHMAAN_CORE_DEV_HOST = '<development-host>'
$env:MEHMAAN_CORE_SERVICE_TOKEN = node -p "require('crypto').randomBytes(32).toString('hex')"
$env:MEHMAAN_CORE_SERVICE_URL = 'http://127.0.0.1:8051'
```

In three shells inheriting those values, run these commands. Open the regular local site, enter the staff view, and use the CORE link. Linux uses the virtual environment’s `bin/python` and `npm`.

```text
npm.cmd run dev
.mehmaan/core-python/Scripts/python.exe -m uvicorn brain.main:app --host 127.0.0.1 --port 8051 --no-access-log
.mehmaan/core-python/Scripts/python.exe -m brain.worker
```

## Commit and processing boundaries

```mermaid
flowchart LR
    PAL[Authorized PAL action] --> T[PAL PostgreSQL transaction]
    T --> P[PAL state update]
    T --> E[Redacted CORE event and outbox]
    E --> W[Scoped Python worker]
    W --> X[Experience and processing status]
    X --> A[Python read API]
    E --> A
    A --> G[Staff-authorized Next.js API]
    G --> D[Metrics, activity and Three.js signals]
```

The PAL transaction already locks the relevant serialized state row. CORE compares selected state fields under that lock. It calls the append function on the same connection before commit. A failed append rolls back the corresponding PAL write. Retried PAL writes use existing turn and write keys, and a scoped unique key makes event append idempotent. Python availability is outside the PAL commit path because the outbox is durable. CORE collection activates only with the flag and matching development connection.

Migration `0002_committed_activity.sql` adds an outbox scope registry, worker heartbeat, ordered per-scope stream positions, and two reviewed append functions. Migration `0003_pal_append_grant.sql` grants execution to the PAL connection from the final function owner. Their dedicated NOLOGIN owner has no RLS bypass. The functions fix their search path, explicitly qualify objects, use bound arguments, and restrict execution. The PAL append accepts only known events, recognized scope shapes and a payload containing subsystem and units. The worker can publish an experience notification only by referencing an actual scoped experience. It inherits the source event’s correlation and causation.

The worker reads scope identifiers from a narrow registry, then operates within individual transaction-local RLS scopes. Leases are bounded to 45 seconds. Claims use `FOR UPDATE SKIP LOCKED`. Remaining attempts are counted in PostgreSQL, retries are scheduled with exponential backoff, and exhausted jobs become failed. Experience storage, notification and outbox delivery commit together.

The current Neon development PAL pool and migration URLs authenticate as the existing PAL administrative role. The append entry point is explicitly granted to that role. A future deployment should use a dedicated PAL application login with only PAL state permissions and execution of the append function. The Python runtime already has its own restricted login. Scope identifiers in the worker registry are one-way digests for browser demos.

## Events and evidence

| Observed boundary | Activity types | Evidence |
| --- | --- | --- |
| Saved PAL turns and proposals | `turn.received`, `action.confirmation_requested` | Authorized turns supply pending intent observations. |
| Orders and service requests | `order.created`, `order.updated`, `order.cancelled`, `order.completed`, `service.requested`, `service.completed` | Committed state transitions are visible in the activity trace. |
| Inventory | `inventory.consumed`, `inventory.restocked` | Actual consumption supplies version 1 demand evidence with observed units as the label. |
| Simulator | `mission.assigned`, `mission.started`, `mission.arrived`, `mission.collected`, `mission.completed`, `mission.interrupted` | Pending ETA, dispatch and anomaly observations. Timing and outcome labels require corresponding measurements. |
| Processing | `experience.recorded`, `experience.validated` | Event inherits the source correlation, provenance and evidence ID. |

Source is derived from the server workflow. Browser demo activity is synthetic, robot transitions are simulation, and authenticated non-simulation hotel operations enter the hotel scope with real provenance. The redacted payload stores a stable subsystem ID and a numeric count. Transcripts, room details, credentials and payment data stay outside event JSON.

## API and scene

Next.js checks the PAL staff session before every query. Python accepts a private service token and validates the supplied server scope. The browser receives approved projections at `/api/core/health`, `summary`, `activity`, and `experiences`. `activity/stream` emits ordered SSE IDs and bounded batches. The browser reconnects with a cursor and falls back to polling. Guest and worker sessions cannot open the command centre.

The dedicated Three.js renderer uses batched point and line geometry, a capped device pixel ratio and bounded event particles. Volumetric fibers are an illustrative topology. Actual events activate colored paths for VAANI, MAYA, Worker, Robotics and Learning. Event details use scoped correlation and evidence identifiers. Keyboard subsystem controls remain available if WebGL fails. The renderer pauses its draw work when the page is hidden or the canvas is off screen.

## Phase 2 readiness

The dashboard reports zero active models until real training produces approved artifacts. Remaining work includes consent-aware memory, recommendation feedback, measured mission duration, explicit corrections for intent learning, training, evaluation and model promotion.

The mission sensor observes committed PAL mission fields. The SQLite ROS launcher is outside the enabled development PostgreSQL path, so Phase 1 verification covers mission classification and the existing recorded replay. A live ROS bridge-to-CORE path remains a separate integration.

## Verified evidence

- Neon development accepted migrations 0002 and 0003. The restricted login passed table-grant and pooled RLS checks after both migrations.
- The Neon browser run recorded six events from an isolated demo order path and persisted two experiences. The validated inventory observation counted two consumed units. The other experience remained pending and the dashboard reported zero active models. The browser verified scoped metrics, VAANI and Learning signals, cursor replay, staff authorization, and guest denial. A separate demo session saw zero events. Blocking the stream triggered polling, and disabling WebGL preserved keyboard subsystem selection.
- All 13 CORE tests passed. The disposable PostgreSQL checks included atomic rollback, payload validation, duplicate retry, concurrent claiming, expired-lease recovery, and once-only processing by a restricted login. Stream tests covered an unavailable service and acknowledged cursor replay.
- The PAL regression suite passed 148 tests, and the Python evidence suite passed three tests. Type checking and the one-worker production build passed. Lint passed with the Git-ignored local tooling directory excluded.
- The authenticated hotel verifier used disposable loopback PostgreSQL. It exercised Reception login, guest check-in, inventory receipt, the guest order and a retried confirmation, then verified that PAL state and its real-provenance event survived a Next.js restart. Shared Neon hotel records were outside this fixture.
- Existing browser regressions passed PAL ordering, billing, role isolation and ground-floor playback. The authenticated Worker run passed check-in, checkout, preview access, claims and mocked guest emails. The existing PostgreSQL restart verifier also passed.
- The final Windows headless Chrome run completed the desktop and mobile captures and measured 69 browser animation callbacks per second in a two-second desktop sample. Earlier successful runs measured 49 and 78. The renderer independently caps draw work to one render each 30 milliseconds. These samples measure browser scheduling.
- Screenshots from the actual app are in [desktop overview](../../.mehmaan/phase1-evidence/neural-overview.png) and [mobile overview](../../.mehmaan/phase1-evidence/neural-mobile.png).
