# Phase 6 implementation and verification

Phase 6 adds session-scoped follow-ups to the existing PAL endpoint. VAANI quotes compound guest requests, MAYA answers stock outlook and housekeeping questions from hotel records, and Worker Assistant resolves housekeeping from its visible queue. The same server-issued role, stay and room still govern the action handlers.

| Work area | Shipped behavior |
| --- | --- |
| Shared context | Versioned role and session scope with bounded focus and a five-minute expiry. Inventory focus retains catalog IDs and the forecast horizon. Housekeeping focus retains the visible order and versions of up to five tasks. PAL's existing drafts, references, pending confirmations and receipts remain authoritative. |
| VAANI | Catalog quotes can include chargeable items and complimentary catalog items. An exact catalog order can be combined with an explicit supported maintenance request. The preview shows the maintenance request separately. A follow-up can replace a named product or add a sugar preparation preference without repeating the draft. Saved-order and service status use current stay records. |
| MAYA | Current stock and next-day outlook use separate facts. A forecast requires three complete, uncensored inventory days under the existing allocation baseline. Restock advice goes through a read path. Housekeeping totals use the requested floor and status. Inventory history displays available recorded allocation evidence. Reservations can be inspected, and the existing Reception form collects dates for new bookings. |
| Worker Assistant | Lists visible cleaning tasks with floor, room, assignment and pending filters. Resolves an ordinal from its previous visible list and verifies the exact task version. Claims and completion require current confirmation. Completion records worker cleaning and leaves Reception inspection pending. |
| Voice | Reuses browser speech recognition, editable dictation, Sarvam STT/TTS and existing Groq hints. Final captions can qualify for a shorter pause. Interim captions and explicit alternatives retain their longer pause. The existing playback controls, microphone capture state and captions stay visible. A transcript can be edited after capture, and editing an in-flight transcript aborts the old request. |
| CORE | Migration `0010_voice_activity.sql` extends the existing transactional, scoped append function. Neural Overview counts transcript turns, generated replies, clarifications, proposals, committed receipt turns and failures from the event stream. Housekeeping claims are recorded from the actual state transition. The event payload contains subsystem and unit count, with timestamps and correlation IDs in the event record. |

## Authorization and execution

PAL binds a turn to the current server session before interpretation and again before execution. A changed context revision rejects a late transcript. Cached turn IDs replay the recorded result. Explicit confirmations use their own IDs and cannot commit a superseded or expired proposal. Existing checkout and transfer code invalidates room-specific state and revokes checked-out sessions. Guest, worker, Reception, hotel and demo reads retain their existing scope.

| Capability | Authority | Confirmation |
| --- | --- | --- |
| Catalog and tariff quote, saved-order status, service status | Stay-scoped PAL state and catalog | Read-only |
| Order and maintenance report | `PLACE_ORDER` and `ADD_ESCALATION` through `runAction` | One PAL confirmation. Every action runs against staged state, and the resulting state and receipts commit together. |
| Inventory observations, allocations, housekeeping and reservations | Existing inventory, operational report and canonical room registry | Read-only |
| Inventory receipts and corrections | Existing `INVENTORY` action with item revision and applicable reason | Existing PAL confirmation |
| Worker cleaning list | Existing role-filtered `roomOperations` view | Read-only |
| Claim and certify completed cleaning | `claim-cleaning` or `complete-cleaning`, validated by `roomOperation` and executed by `applyRoomOperation` | Two-minute preview, current eligibility and task version checked inside the PAL transaction |
| Approve room readiness | Existing Reception inspection workflow | Reception authorization and physical inspection evidence |

If stock, price, task version or permissions change before confirmation, PAL returns the failure and asks for a current quote or task selection. A submitted action can finish before the client interrupts playback. Operational receipts are authoritative for completed work.

## Language, learning and delivery boundaries

Unicode normalization preserves native letters, marks and numbers. The checked-in fixture exercises English, Hindi, Gujarati, Hinglish, and Gujarati-English examples through authenticated PAL routes. Automatic speech locale can follow a high-confidence provider result on a later turn. Manual reply-language selection remains available. Reply localization depends on the existing templates or configured translation adapter. The read path can try a validated translation. The new housekeeping writes use the original finalized text or an explicit confirmation ID.

Preparation preferences are relayed to the hotel team. A request for no added sugar is a preparation instruction. Ingredient and allergy checks remain in the existing food-facts and kitchen verification workflows. Product replacements must resolve to the current catalog. Cross-domain order and maintenance parsing is purposely limited to an exact order followed by an explicit supported maintenance clause. Independent unavailable steps need a revised request.

The character n-gram model still assists with PAL's narrow supported intent classes. PAL owns item, quantity and referent validation. The approved intent artifact and governance workflow were retained. Ordinary edits and changes of mind produce action evidence only. The existing consented correction, recommendation and checkout memory paths continue to govern eligibility. Phase 5 automatic fitting still covers eligible synthetic recommendation feedback. Hosted artifacts, real-world evaluations and production rollout remain open.

Delivery uses existing PAL, Worker and simulation contracts. Checkout housekeeping and the recorded Room 102 delivery are different workflows. The recorded run supports playback and collection-pose verification. A live mission requires current simulator telemetry and the existing physical handoff checks. Dedicated robotics ML, robot scheduling research and controller redevelopment remain deferred.

## Running the implementation locally

Use the project's existing environment configuration for local development. For the provider-free fixtures, the verifiers create their own databases and disable provider calls. Use a disposable loopback PostgreSQL admin target for CORE verification and a local Python environment with `brain/requirements.txt` installed.

```powershell
npm.cmd run dev
# For configured local CORE web, API and worker processes
npm.cmd run dev:core
```

```powershell
$env:CIRCLE_NODE_TOTAL = '2'
$env:NODE_OPTIONS = '--max-old-space-size=450'
npm.cmd run build
npm.cmd run typecheck
npx.cmd vitest run lib/pal/phase6.test.ts --maxWorkers 1
npm.cmd run verify:pal
npm.cmd run verify:talk
$env:MEHMAAN_PHASE6_EVIDENCE = Join-Path (Resolve-Path .mehmaan) 'phase6-evidence'
node tooling/verify-worker-flow.mjs
$env:CORE_TEST_POSTGRES_URL = 'postgresql://phase6admin@127.0.0.1:55447/postgres'
$env:CORE_PYTHON = (Resolve-Path .mehmaan/core-python/Scripts/python.exe).Path
$env:OPENBLAS_NUM_THREADS = '1'
npm.cmd run verify:core:hotel
npm.cmd run verify:core
npx.cmd vitest run --maxWorkers 1
& $env:CORE_PYTHON -m unittest brain.learning.test_continuous brain.learning.test_learning brain.tests.test_hotel_layout brain.tests.test_experiences brain.tests.test_memory
```

## Credential handling

Phase 6.0 flagged database connection strings visible in IDE context. The variable-name check found `PAL_DATABASE_URL`, `PAL_DATABASE_DIRECT_URL`, `DATABASE_URL` and `DATABASE_URL_POOLED` in local configuration. Rotation status is unconfirmed. The project owner should verify and rotate any exposed credentials through the authorized database administration workflow and update dependent secret references. Keep this action separate from the disposable local checks.

## Transcript evidence

The six audit assertions used real authenticated PAL routes with a disposable SQLite hotel and blocked provider calls. Each assertion was run before the behavior changed and again after implementation. A failure meant that the specific requested outcome or field was absent. Several baseline replies recognized part of the request.

| Role | Behavior | Phase 6.0 | Phase 6 |
| --- | --- | ---: | ---: |
| VAANI | Compound catalog quote | 0/1 | 1/1 |
| VAANI | Exact sugar preparation note | 0/1 | 1/1 |
| MAYA | Tomorrow stock outlook | 0/1 | 1/1 |
| MAYA | Read-only stock and restock advice | 0/1 | 1/1 |
| MAYA | Pending housekeeping by floor | 0/1 | 1/1 |
| Worker Assistant | List the actual cleaning task on a given floor | 0/1 | 1/1 |

The authenticated transcript suite covers 21 scenarios, including those six regressions. It checks 12 guest scenarios, six Reception scenarios and three Worker scenarios. Five guest quote examples verify exact quoted quantities and prices in Hindi (1/1), Gujarati (1/1), Hinglish (1/1) and Gujarati-English (2/2). Multi-turn fixtures check guest slot repair, one compound commit, atomic failure when stock changes, inventory follow-up, clarification for bottle sizes, stale Worker proposals, cleaning ownership and cross-room access denial. The catalog distinguishes ₹25 Chai from ₹60 Tea. VAANI asks for another product when the fixture menu lacks a cheese sandwich and can quote the catalog’s ₹110 paneer sandwich with coffee and towels for ₹290.

The benchmark measures operational outcomes and selected slots. The small fixture has limited language and intent coverage. A larger independent corpus with labeled intent classes, measured intent macro F1 and slot accuracy for every domain remains open. The guarded tests observed zero unauthorized writes in their covered cases.

## PostgreSQL receipts and safety evidence

The disposable PostgreSQL hotel fixture confirmed the two-bottle ₹40 order `3c6f96e8-d07d-4415-8b0f-76db7436897e` and the Room 208 cleaning claim `752abe99-7072-4820-a135-4c207ad28376`. Replaying the confirmations returned the same receipts. Both remained available after restart. The fixture matched these business outcomes with scoped, redacted CORE records and verified that an insufficient-history MAYA query stayed read-only. The database and credentials were created solely for this check.

## Changed files and remaining acceptance work

| Area | Files |
| --- | --- |
| Conversation and authority | `lib/agents/{context,housekeeping,maya,vaani,worker}.ts`, `app/api/pal/route.ts`, `lib/pal/{contracts,conversation,database,guest-order,guest-order-lifecycle,language,validation,worker-assistant}.ts` |
| Voice and CORE | `front-desk/{Pal.tsx,turn-end.ts}`, `lib/intelligence/events.ts`, `brain/migrations/0010_voice_activity.sql`, `brain/main.py`, `front-desk/intelligence/{Dashboard.tsx,contracts.ts}` |
| Verification | `lib/pal/phase6.test.ts`, `tooling/verify-core-hotel.mjs`, `tooling/verify-worker-flow.mjs` |
| Traceability | Master blueprint, development guide, original readiness audit and this report |

| Remaining requirement | Current boundary |
| --- | --- |
| Independent multilingual evaluation | Create a frozen, independently reviewed corpus for all roles and score intent macro F1, joint interpretation, references and mutations per language. The 21 scenarios are regression coverage. |
| General cross-domain planning | The existing action union and authoritative handlers cover the implemented combinations. An exhaustive tool registry and a dependency graph for unrelated actions remain open. |
| Broader Worker and Reception commands | Service completion notes, delivery operations, booking dates and readiness inspection still use their existing operational screens when the assistant cannot confirm all required details. |
| Real-time voice evaluation | Live microphone and provider quality, time to first audible response, and acoustic interruption require a controlled device run. Streaming recognition and synthesis remain open. |
| Extended CORE analytics and learning | CORE tracks committed turns and receipts. Stage-by-stage provider failure, interruption and latency dashboards, and independently validated multilingual model updates remain open. |
| Live delivery | Requires the existing simulator bridge and current telemetry. Recorded replay is evaluated independently. |

## Verification runs

| Verification | Result |
| --- | --- |
| Phase 6 authenticated transcript regressions | 21/21 after the catalog variant fix |
| Full TypeScript suite using loopback PostgreSQL and the CORE Python executable | 343/343 across 28 test files |
| Production build and type checking | Passed with one Next.js page-data worker |
| PostgreSQL persistence and hotel integration | Both verifiers passed with disposable loopback databases |
| Mocked Chrome Talk | Passed hands-free, manual, playback interruption, provider failure, Wispr draft, mobile and desktop coverage |
| Focused Worker browser flow | Confirmed the context-selected Room 208 task and submitted a mocked microphone turn that returned its current claimed status |
| Full Worker browser verifier | Passed the mocked microphone queue query, contextual claim, room change, checkout, cleaning completion, Reception inspection and recorded preview |
| PAL Chrome demo | Passed guest orders, billing, isolated roles and ground-floor playback |
| Recorded Room 102 replay | Passed motion, collection-pose, camera, pause and dock-seek checks. All 24 room labels were visible and distinct at 390 px and 1,440 px. |
| Python suites | 15/15 in the initial and final isolated runs. A concurrent run hit Windows memory pressure while loading a model artifact. |
| Repository source lint | Passed with zero warnings after excluding generated `.mehmaan`, browser runtime and model artifact directories |

Browser evidence uses a disposable hotel and synthetic fixture accounts. The VAANI order preview shows the exact preparation note. The MAYA outlook explains insufficient history. The Worker confirmation identifies the task selected from the previous list. [VAANI order preview](../../.mehmaan/phase6-evidence/vaani-compound-preview.png) · [MAYA outlook](../../.mehmaan/phase6-evidence/maya-stock-outlook.png) · [Worker confirmation](../../.mehmaan/phase6-evidence/worker-housekeeping-claim.png)

The Room 102 recording rendered the collection pose at `x=5.4065`, `y=4.0923` with the lid at `1.2429` radians. The preview verifier observed zero PAL requests and zero page errors. [Recorded Room 102 collection](../../.mehmaan/phase6-evidence/replay-room102.png)

The live local CORE service read real events from the disposable PostgreSQL fixture using a restricted runtime role. The Reception screenshot shows activity from a confirmed VAANI order, a Worker queue read and a MAYA stock outlook. [CORE Assistant activity](../../.mehmaan/phase6-evidence/core-assistant-activity.png)

### Mocked voice timing

The same `verify:talk` Chrome fixture measured two ordinary and two ambiguous turns using mocked microphone, STT, TTS and playback. Each cell is median / p95 in milliseconds.

| Stage | Ordinary baseline | Ordinary Phase 6 | Ambiguous baseline | Ambiguous Phase 6 |
| --- | ---: | ---: | ---: | ---: |
| Endpoint detection | 780 / 832 | 703 / 721 | 830 / 836 | 686 / 686 |
| Final transcription | 7 / 7 | 6 / 7 | 12 / 15 | 8 / 8 |
| PAL response | 39 / 42 | 13 / 14 | 47 / 48 | 23 / 29 |
| Reply ready to playback event | 12 / 17 | 3 / 3 | 6 / 6 | 3 / 3 |
| End of speech to playback event | 837 / 897 | 725 / 741 | 894 / 898 | 718 / 723 |

Live speech accuracy, provider latency and time to physical audible output remain unmeasured.
