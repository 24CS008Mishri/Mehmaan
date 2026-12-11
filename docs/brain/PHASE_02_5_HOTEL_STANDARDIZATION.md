# Phase 2.5 — Canonical hotel architecture

MEHMAAN has 24 guest rooms across three guest floors. All current physical-room assignments use the version 1 registry. Existing operational and financial records retain their recorded room references.

| Physical floor | Index | Guest rooms | Three.js level height | Configured robot |
| --- | --- | --- | --- | --- |
| Ground floor | 0 | 101–108 | 0 m | Robot 1 |
| First floor | 1 | 201–208 | 2.7 m | Robot 2 |
| Second floor | 2 | 301–308 | 5.4 m | Robot 3 |

The floor-group digit is one greater than the physical floor index. The pool, roof terrace, service lift, reception, loading bays, docks, corridors and staircases are architectural or service areas.

## Shared source and integration

- `config/hotel/mehmaan-layout.json` supplies room identities, floors, versions, corridor identifiers and asset references. TypeScript and Python validate its shape and membership. Coordinates come from the existing ground and upper gallery geometry files referenced by the registry. The conversion to Three.js remains `(x, height, -y)`. Each floor's robot uses its configured floor-local map. This phase preserves the existing recorded Room 102 poses and introduces no paths or physical robot behavior.
- Reception projects the 24 physical rooms over existing billing state. A missing room row is available and receives its stay row on check-in. The check-in transaction still rejects duplicate occupancy. Legacy active stays remain visible to Reception for checkout and retain their original identities. Existing unsupported room assignments require an explicit migration decision. PAL checks the authenticated stay on every guest request. Queued-order room reassignment validates the canonical destination and existing dispatch constraints.
- Reception, canonical training and Digital Twin reuse the existing detailed Three.js scene. Reception exposes a floor selector, selectable room labels with door focus, and an accessible browser control that still works without WebGL. Its room details derive from Reception's authorized view. The public preview receives geometry only. Digital Twin has the shared scene foundation and future scenario overlays.
- MAYA uses the same capacity and stay projection for occupancy. It can summarize open service requests by floor. Worker requests retain the validated destination of their associated PAL order or service request. Guest-specific CORE memory remains stay-scoped. Checkout immediately invalidates the guest session. Automatic checkout-triggered VAANI memory cleanup and cross-guest isolation remain Phase 3 acceptance requirements.
- Training defaults to the canonical 24-room configuration. Its occupancy preview uses synthetic inputs only. Experimental hotel uses a configurable capacity and a visibly distinct room list and scene. Explicit canonical jobs include the layout version in new manifests. Legacy requests and dataset snapshots retain their historical generator input behavior. The model feature names, stored datasets, evaluated versions and artifact checksums require no migration or overwrite.

## Read-only compatibility audit

Run `node tooling/audit-hotel-rooms.mjs --local-only` or supply the independently verified direct Neon development hostname as the first argument. The audit shows room numbers and aggregate counts. It does not emit guest information, location credentials, or payloads.

| Source | Documents | Active obsolete stays | Historical obsolete references | Invalid / duplicate active identities / obsolete missions |
| --- | --- | --- | --- | --- |
| SQLite authenticated hotel | 0 | 0 | 0 | 0 / 0 / 0 |
| SQLite legacy demo | 1 | 0 | 15 | 0 / 0 / 0 |
| SQLite browser demos | 28 | 0 | 112 | 0 / 0 / 0 |
| Neon development authenticated hotel | 1 | 0 | 1 | 0 / 0 / 0 |
| Neon development legacy demo | 1 | 0 | 4 | 0 / 0 / 0 |
| Neon development browser demos | 13 | 0 | 58 | 0 / 0 / 0 |

The existing JSON storage format supports the registry without a new migration. No room IDs were remapped or deleted and none of the 29 local SQLite demo documents were imported. Core grants and RLS retain their existing behavior. The 24 destinations are modeled and configured using the existing navigation data. Refer to the robotics repository's historical measured evidence for live reachability and mission results. This phase verifies the web contract and recorded replay independently of Ubuntu or ROS.

## Team workflow and current boundaries

Update the registry and both validation paths together when an approved architectural change is needed. Keep historic datasets, financial records and replay assets versioned as recorded. Reception can transfer a stay to a different available canonical room before orders, folio entries or open service requests attach to it. The stay ID is retained, authenticated guest sessions move to the new room, pending conversation state is cleared, and unused invitations are retired. Reception currently supports check-in, checkout and the existing occupied/available states. Reservation, cleaning and maintenance as room lifecycle statuses require persisted business state. Keep verified guest identity and the active stay as the basis for guest-specific memory.

## Verification results

- The Chromium and disposable PostgreSQL run verified 24 Reception rows and eight per floor, check-in to room 102, duplicate and obsolete-room rejection, an authenticated stay transfer through room 208 and back, the room 102 Worker service destination, the existing guest checkout boundary, and scoped CORE inference and memory. It verified the canonical Training Laboratory view and the isolated experimental controls. A separate authenticated hotel verifier confirmed PAL state and CORE event persistence after restart. [Browser results](../../.mehmaan/phase3-evidence/mehmaan_core_test_8c9dca7d7dfcdac6/results.json) · [Restart log](../../.mehmaan/phase25-evidence/hotel-restart-final.log)
- The public preview preserved eight distinct room labels and the lift at desktop and 390-pixel widths. The recorded Room 102 run reached its measured handoff pose, followed the robot and returned to the dock. The verifier recorded zero PAL requests and zero page errors. [Replay log](../../.mehmaan/phase25-evidence/preview-final.log)
- The TypeScript suite passed 317 tests with PostgreSQL and Python-backed CORE checks enabled. The Python suite passed 12 tests. Type checking, the production build and lint passed. Lint excluded ignored local evidence and the existing generated agent-hook runtime.

[Reception hotel view](../../.mehmaan/phase3-evidence/mehmaan_core_test_8c9dca7d7dfcdac6/canonical-reception.png) · [Canonical Training Laboratory](../../.mehmaan/phase3-evidence/mehmaan_core_test_8c9dca7d7dfcdac6/canonical-training.png) · [Ground-floor geometry](../../.mehmaan/phase25-evidence/ground.png) · [Room 102 replay](../../.mehmaan/phase25-evidence/replay-room102.png) · [Sanitized room audit](../../.mehmaan/phase25-evidence/room-audit.jsonl)
