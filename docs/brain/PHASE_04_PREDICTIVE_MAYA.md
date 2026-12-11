# Phase 4 — Predictive MAYA and room operations

Reception opens Predictive Operations inside the existing Digital Twin at `/core/digital-twin/operations`. It reads the same hotel state as MAYA and Reception Rooms. The existing Three.js exterior and the three canonical floors show read-only status annotations. The room list and inspector remain available without WebGL. The public preview supplies no operational state.

## Room lifecycle

PAL stores readiness, reservations and housekeeping with its existing hotel document. PostgreSQL row locking and SQLite immediate write transactions serialize check-in, reservations, checkout and transfers. The active stay remains the single occupancy record. Existing vacant rooms default to available when no readiness record or live reservation applies.

| Operation | Conditions and resulting state |
| --- | --- |
| Reserve or cancel | Reception books a vacant ready room and supplies arrival and departure. Overlapping intervals are rejected. A booking protects the room until conversion, cancellation or its departure time. |
| Check in | Reception starts a new stay in a ready vacant room. A booked room requires a matching reservation within its arrival and departure window. PAL then issues the usual guest invitation. |
| Check out | PAL validates the folio and existing delivery safeguards, invalidates guest access, marks the room cleaning and creates one housekeeping task. The PostgreSQL transaction records the VAANI cleanup even when the intelligence feature is turned off, provided the lifecycle migration is installed. |
| Clean and inspect | The claiming worker confirms completion. Reception confirms its own inspection to release the room. A timer cannot release the room. |
| Maintenance | Reception can take an available vacant room out of service and return it following inspection. PAL rejects maintenance on a room with an active stay and rejects check-in while maintenance is open. |
| Transfer | The receiving room must be ready, unreserved and vacant. PAL preserves the stay, consented preferences, past order destinations, settled payments and folio records. The departed room enters cleaning. Active orders, assigned missions, open service requests, pending payments and undecided charges block the transfer. |

## Inventory and workload

The baseline uses up to seven past complete India-time inventory days. Three uncensored covered days are required. A day begins with a known persisted stock balance. Reaching zero makes that day ineligible for inference. Allocation increases, returns, wastage and count corrections remain distinct. Recorded accepted allocations are a lower bound on hotel demand. PAL has no comprehensive ledger of declined or uncaptured requests at a stockout. The live estimate also lacks supplier lead time and confirmed future receipts. Suggested restock uses `ceil(expected + low_stock - usable)`, floored at zero. Existing stock already reflects reservations, so the estimate uses that figure once. The one-day advisory has no calibrated interval or multi-day prediction.

The model comparison uses an explicit Reception occupancy estimate and scenario, a compatible catalog item, and seven consecutive eligible previous days. The current operational date supplies the weekday, the seven-day mean and the value seven days prior. This aligns the lag with the Phase 2 v1 contract. The independent next-day baseline remains available during service outages. CORE runs only the active hotel-scope artifact after checking its checksum, serializer and exact dependencies. It compares the actual prediction to the seven-day mean, stores both with provenance and emits scoped events. Shadow shortage events subtract allocations already recorded that day before comparing estimated remaining allocations against usable stock. The four existing model families and their synthetic evaluation retain their existing scope. Shadow forecasts stay advisory and do not modify stock.

Anomaly rules flag major wastage, count discrepancies, allocation spikes where the prior evidence supports a comparison, and service requests open beyond one hour. Acknowledgment, investigation, confirmation, false positive and resolution are explicit staff decisions. Review history persists the observation and a restricted actor reference. Disappearing conditions drop from the current alert list. The anomaly model requires joint measured delay, staffing and robot coverage, so the hotel uses documented rules. Alert results describe operational observations.

Floor workload counts occupied rooms, open orders and service requests, unfinished housekeeping and rooms under maintenance. The recommendation prioritizes the floor with the largest open queue and exposes current claims. Staff presence, floor proximity, shift eligibility and future workload lack measured coverage. The displayed workload is a current rule-based estimate. Task confirmations preserve timestamps for measured housekeeping duration.

## Authorization and ownership

`GET /api/pal?operations=1` is Reception-scoped. PAL operations `room-operation`, `review-operation` and `shadow-demand` reuse authenticated PAL sessions. Workers receive pending housekeeping and their own tasks through the existing dashboard view. Worker credentials authorize the claim and completion transitions. Reception authorizes final inspection. The shadow request constructs inventory features server-side and uses a bounded, loopback service call. Migration 0008 adds restricted publishers for scoped activity. Checkout uses the existing stay-specific memory guard and outbox. Guest and synthetic demo sessions have no access to operational reports.

The PAL database login still needs its state-table initialization privileges and narrow publisher grants. A separate migration role and a provisioned PAL login with explicit state-table and function grants are deployment follow-up. Python uses its restricted CORE role. Staff review, housekeeping timestamps and scoped predictions supply evidence for Phase 5 evaluation. When a saved shadow prediction's date matches a complete, uncensored day, the dashboard compares it to the recorded allocations and shows absolute error. Exact unmet demand, a durable prediction-outcome join and formal learning eligibility still need validated capture.

## Local startup and verification

Use a verified development database. Apply the additive migrations and start PAL with its local CORE processes.

```powershell
npm.cmd run db:migrate -- --development-host <verified-development-host>
$env:MEHMAAN_CORE_MAYA_MODE = 'shadow'
npm.cmd run dev:core -- <verified-development-host>
```

Sign in to Reception in hotel mode. To run the model comparison, open Training Laboratory in the hotel scope and ensure demand v1 is active and its registered checksum matches an artifact under `MEHMAAN_ARTIFACT_ROOT`. Select a compatible item and enter the occupancy estimate and documented operating conditions in Predictive Operations. The inventory baseline and room workflows operate with hotel access independently of shadow mode.

Set `CORE_TEST_POSTGRES_URL` to the admin connection for a disposable loopback cluster. The extended verifier creates its own database and artifact directory. It blocks provider requests.

```powershell
npm.cmd run build
node tooling/verify-core-phase3.mjs --phase4
npm.cmd run verify:pal
node tooling/verify-worker-flow.mjs
npm.cmd run verify:talk
npx.cmd vitest run --maxWorkers 1
npm.cmd run typecheck
npm.cmd run lint -- --ignore-pattern '.mehmaan/**' --ignore-pattern '.github/modernize/.runtime/**'
```

## Implementation and local evidence

| Area | Files |
| --- | --- |
| Canonical room state and safe transitions | `lib/hotel/lifecycle.ts`, `lib/pal/hotel-access.ts`, `lib/pal/validation.ts`, `lib/pal/database.ts`, `lib/pal/guest-mail-outbox.ts` |
| Reception and Worker Assistant | `front-desk/StayAccess.tsx`, `front-desk/Housekeeping.tsx`, `front-desk/WorkerDashboard.tsx`, `lib/store.ts`, `lib/pal/contracts.ts` |
| Forecasts, reviewed alerts and MAYA | `lib/intelligence/operations.ts`, `lib/pal/conversation.ts`, `app/api/pal/route.ts`, `brain/operational_demand.py`, `brain/main.py` |
| Durable activity and feature-independent checkout | `brain/migrations/0008_operational_activity.sql`, `lib/intelligence/events.ts`, `lib/intelligence/memory/lifecycle.ts` |
| CORE dashboard and reused hotel scene | `app/core/[[...section]]/page.tsx`, `app/api/core/[...endpoint]/route.ts`, `front-desk/intelligence/operations/`, existing CORE dashboard, `front-desk/CanonicalHotelView.tsx`, and the existing `ROS2 Simulation/phase4a` viewer |
| Tests and configuration | `lib/hotel/lifecycle.test.ts`, `lib/intelligence/operations.test.ts`, `lib/pal/pal.test.ts`, `tooling/verify-core-phase3.mjs`, `tooling/verify-worker-flow.mjs`, `.env.example` |

In the disposable PostgreSQL fixture, the approved demand v1 random forest predicted **8.86 units** for water bottles against a **9.00-unit trailing mean** across seven eligible days. The inventory advice used one usable unit, nine expected allocations and a five-unit reserve. That yielded eight units of estimated shortfall and a thirteen-unit restock recommendation. Two allocations already recorded that day reduced the shadow estimate to 6.86 additional units. The repeated shadow request returned the same prediction ID. The fixture verified the recorded output and checked that available stock remained at one. These measurements come from controlled fixture transactions. They establish execution and provenance. Live hotel accuracy remains unmeasured. [Fixture results](../../.mehmaan/phase3-evidence/mehmaan_core_test_0f2651a7b32c97a6/results.json)

The fixture confirmed booking conversion and conflict protection, maintenance rejection and release, exactly one checkout cleaning task, worker completion, Reception inspection, preservation of a paid folio and its historical room references, rejection of an active mission transfer, and restart persistence. Checkout revoked the old session and reduced eligible VAANI memory from five to zero after worker recovery. The fixture also confirmed a durable cleanup request when intelligence was disabled. The final combined Chromium run rendered the Room 102 cleaning marker in the 3D viewer and verified room selection at 390 pixels with WebGL disabled. Earlier captures encountered WebGL context loss. The viewer listens for restoration to reinstate its camera controls. [Dashboard](../../.mehmaan/phase3-evidence/mehmaan_core_test_0f2651a7b32c97a6/operations-dashboard.png) · [Inventory](../../.mehmaan/phase3-evidence/mehmaan_core_test_0f2651a7b32c97a6/predictive-inventory.png) · [Anomaly review](../../.mehmaan/phase3-evidence/mehmaan_core_test_0f2651a7b32c97a6/anomaly-review.png) · [Housekeeping](../../.mehmaan/phase3-evidence/mehmaan_core_test_0f2651a7b32c97a6/housekeeping.png) · [3D room status](../../.mehmaan/phase3-evidence/mehmaan_core_test_0f2651a7b32c97a6/room-status-3d.png) · [Accessible fallback](../../.mehmaan/phase3-evidence/mehmaan_core_test_0f2651a7b32c97a6/room-status-fallback.png)

The complete TypeScript run passed 321 tests and Python passed 12. The authenticated PostgreSQL hotel verifier, the PAL demo browser verifier, the Worker Assistant browser flow, mocked voice, the Room 102 robot replay, type checking, repository-source lint and the production build passed. The first build hit the Windows commit limit and passed on a single-worker retry. The original guest replacement regression initially expected immediate check-in after checkout. It now verifies that immediate check-in is blocked and exercises cleaning and inspection before running the previous isolation assertions. A combined Chromium run passed VAANI's browser assertions and stopped at Chrome's first operations screenshot. The final combined run completed the VAANI and operations captures. [Room 102 replay log](../../.mehmaan/phase4-regression-evidence/replay.log)
