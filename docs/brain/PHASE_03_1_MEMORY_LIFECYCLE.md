# Phase 3.1 — VAANI stay memory lifecycle

MEHMAAN uses the canonical hotel registry for its 24 guest rooms across three floors. PAL issues an authenticated guest session for a unique stay. Room context can change independently of the stay. A server-derived stay subject scopes private memory. A room assignment or contact address grants no memory access.

## Checkout and recovery

Phase 3 checked the active stay at authorization and eventually expired memory. Phase 3.1 also removes the stay's guest sessions, unused invitations, conversation snapshots and active proposals when checkout commits. The existing PostgreSQL transaction writes the closed-stay marker, redacted lifecycle events and outbox request together with PAL state. Rollback cancels all those changes. SQLite still clears PAL sessions and invitations in its checkout transaction. Personal CORE memory uses the verified PostgreSQL development path.

Python memory operations take the same subject lock as checkout and reject closed subjects. A database trigger rejects writes to closed hotel subjects. The web gateway checks the authenticated session again after awaiting the sidecar, including responses that already contain data. A durable marker remains after cleanup, so retrying an old request still fails after the earlier data has been deleted. The outbox uses its existing worker lease and five-attempt retry policy. Lease expiry makes unfinished jobs available again. Terminal failure and scheduled retry are visible in staff activity. Cleanup deletes only memories for the mapped hotel subject and completes in the same transaction as the outbox delivery acknowledgement.

When Python or the worker is offline, PAL continues checkout and the outbox retains the instruction. Reception can see cleanup status and hotel-wide counts of active memory and consent, plus the next expiry, when the CORE API is reachable. Checkout removes a stay from those aggregates immediately. Neural Overview records timestamps, correlations and processing status. The teaching graph retains its own synthetic scope. Browser polling detects invalidation in open tabs, clears the active store, unmounts the assistant and cancels its audio and pending requests. The signed-out guest sees a session-ended message. The application keeps VAANI state in memory and uses no personal preference keys in Web Storage.

Approved transfers preserve the stay subject and saved preferences. PAL resets conversation state and changes the session's memory context. The context check invalidates old interpretation reviews and exposure feedback. Existing transfer protections for attached business activity still apply.

## Retention

| Data | Treatment |
| --- | --- |
| Guest sessions, invites and PAL conversation state | Removed during checkout. Open-browser state clears when the checkout result or invalidation reaches the tab. |
| Guest-scoped CORE memories | The worker removes consent, preferences, previews, corrections, recommendation exposures, observed orders and other records bound to the stay subject. |
| Closed-stay marker | The scoped, pseudonymous protection marker is retained to reject old writes. Reception sees aggregate job status. |
| Orders, folios, accounting, payments and completed requests | Existing operational and financial retention applies. |
| CORE telemetry, feedback, predictions and learning evidence | The existing minimized evidence remains. Timestamps and correlation identifiers can make records linkable. Treat them as restricted telemetry and exclude hotel feedback from fitting under the current adapter. Persisted evidence does not include raw guest speech or the stored phrase digest. |
| Approved models, datasets, versions and artifacts | Existing retention and approval rules apply. The cleanup worker targets stay memory only. |
| Backups | Existing backups may contain older private rows. Restrict access and reapply newer committed closures before exposing a restored snapshot. Use the organization's approved backup retention window. If reviews find personal data in a trained artifact, quarantine the impacted version and evaluate a replacement from eligible data. |

Returning-guest restoration is disabled. PAL verifies access to the current stay through a Reception-issued invitation. It has no verified durable person identity, recovery proof or cross-stay consent record. A future identity provider must supply those independently of the room, contact string and prior browser session.

## Run and verify

Apply migrations 0006 and 0007 through the normal runner. Only target the confirmed development endpoint. Keep `MEHMAAN_CORE_ENABLED` enabled on the verified PostgreSQL PAL instance once it holds personal CORE memory so checkouts continue writing lifecycle jobs even while the sidecar is offline.

```powershell
npm.cmd run db:migrate -- --development-host <verified-direct-development-host>
npm.cmd run dev:core -- <verified-direct-development-host>
```

For isolated tests, set `CORE_TEST_POSTGRES_URL` to the admin connection for a disposable loopback cluster and optionally set `CORE_PYTHON` to the Python executable. Use a PostgreSQL cluster dedicated to fixtures.

```powershell
$env:CORE_TEST_POSTGRES_URL = 'postgresql://phase3admin@127.0.0.1:55443/postgres'
$env:CORE_PYTHON = (Resolve-Path .mehmaan/core-python/Scripts/python.exe).Path
npm.cmd run build
npm.cmd run verify:core:hotel
npm.cmd run verify:core:phase3
npx.cmd vitest run --maxWorkers 1
.mehmaan/core-python/Scripts/python.exe -m unittest brain.tests.test_hotel_layout brain.tests.test_experiences brain.tests.test_memory brain.learning.test_learning
npm.cmd run typecheck
npm.cmd run lint -- --ignore-pattern '.mehmaan/**' --ignore-pattern '.github/modernize/.runtime/**'
node tooling/verify-worker-flow.mjs
npm.cmd run verify:talk
```

To verify the robot replay, start the production build locally, point `PREVIEW_PORT` to that listener, and run `node 'ROS2 Simulation/phase4a/verify-preview.mjs'`. The replay fixture checks the hotel and the recorded motion in Chrome.

Phase 4 can consume redacted lifecycle and operational status through the existing scoped event interfaces. Advanced identity federation and automatic recovery from a terminal cleanup failure require separate governance and operational decisions.

## Implementation and evidence

| Area | Files |
| --- | --- |
| Atomic lifecycle and authorization | `brain/migrations/0006_stay_memory_lifecycle.sql`, `lib/intelligence/events.ts`, `lib/intelligence/memory/lifecycle.ts`, `lib/pal/guest-mail-outbox.ts`, `app/api/pal/route.ts` |
| Cleanup, retries and stale-write protection | `brain/memory/lifecycle.py`, `brain/memory/repository.py`, `brain/memory/api.py`, `brain/worker.py`, `brain/learning/registry.py` |
| Room transfer and browser cleanup | `lib/pal/hotel-access.ts`, `lib/pal/database.ts`, `lib/intelligence/memory/gateway.ts`, `lib/intelligence/memory/http.ts`, `lib/store.ts`, `front-desk/FrontDesk.tsx`, `front-desk/StayAccess.tsx` |
| Staff visibility | `brain/migrations/0007_stay_memory_summary.sql`, `brain/main.py`, `front-desk/intelligence/contracts.ts`, `front-desk/intelligence/memory/Explorer.tsx` |
| Runtime grants and verification | `tooling/core-runtime.mjs`, `tooling/verify-core-phase3.mjs`, `brain/tests/lifecycle_retry_integration.py`, `tooling/verify-talk.mjs` |
| Project requirements | `MEHMAAN_CORE_MASTER_BLUEPRINT.md`, `docs/brain/DEVELOPMENT_GUIDE.md`, `docs/brain/PHASE_03_SELF_LEARNING_VAANI.md`, `docs/brain/PHASE_03_1_MEMORY_LIFECYCLE.md` |

The final PostgreSQL and Chrome fixture measured five private records before cleanup and zero afterward. It read a recorded correction, preserved the coffee preference during a transfer to Room 208 and back, and received HTTP 401 for an in-flight read and a delayed service write after checkout. The next stay had an empty context even though the Reception fixture reused the contact address. The worker recovered both queued cleanup jobs, and the fixture recorded one completion for the original stay. Two open guest tabs returned to the session-ended screen. [Fixture results](../../.mehmaan/phase3-evidence/mehmaan_core_test_6bef60d2e3ce92fa/results.json) · [Lifecycle status](../../.mehmaan/phase3-evidence/mehmaan_core_test_6bef60d2e3ce92fa/stay-memory-lifecycle.png) · [Guest session ended](../../.mehmaan/phase3-evidence/mehmaan_core_test_6bef60d2e3ce92fa/guest-session-ended.png)

The same fixture tested rollback, retry, terminal failure, and a direct stale write under the runtime role. Reception's active counts excluded the closed stay while its rows still waited for deletion. A runtime query with the aggregate flag could not read private rows without the correct subject. Checkout preserved four model families, their artifact SHA-256 checksums, the dataset manifest, training and evaluation records, eight approval actions, the demand observation, and the operational and financial snapshot. Earlier full runs encountered Windows memory pressure and an incomplete production build. The final run used a single-worker build and a two-renderer Chrome process limit.

The TypeScript suite passed 317 tests and Python passed 12. The standalone PostgreSQL hotel fixture verified guest ordering, event provenance, deduplication and restart persistence. Type checking, the production build, and lint covering repository sources passed. Plain `npm.cmd run lint` also scans the local `.mehmaan` evidence folder and `.github/modernize/.runtime`, where it reported 16 errors and five warnings in generated or environment-owned files. The robot replay passed at desktop and mobile widths. [Replay log](../../.mehmaan/phase31-evidence/replay.log)

The Worker Assistant passed on a sequential retry after a button action timed out during the first run. Voice passed with a demo access environment, mocked microphone and speech providers, and reduced Chrome resource usage. Earlier voice runs encountered a Chromium resource error and inherited the local hotel access mode. The voice fixture now sets its demo access mode explicitly.
