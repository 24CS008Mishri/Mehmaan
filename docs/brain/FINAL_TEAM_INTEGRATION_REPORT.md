# MEHMAAN team integration

## Git and conflict ledger

| Reference | Value |
| --- | --- |
| Original branch and merge base | `main` at `28ffacd23f099102f2a4a4741e3b9609f4ee324e` |
| Local CORE safety branch | `safety/mehmaan-core-phase-0-9` at `4dd79c1b6042fa87a9e878e617f6fbf40c68767b` |
| Original HEAD safety branch | `safety/mehmaan-core-original-head` |
| Fetched `origin/main` | `1c0106fff1dbf88ab67d272cd29e0f16454f7bae` |
| Local integration branch | `integration/mehmaan-core-team-merge` |
| Incoming changes | `8c27c78` adds complex hotel cases, `8c00bb5` merges ROS workflows, and `1c0106f` adds live room allocation and multilingual operations. |

The source audit was supplied as a local download for the same fetched commit. The merge resolved 27 conflicted paths. Git retains both parents and their attribution. The original `main` ref and local editor settings remain available separately.

| Conflict or integration boundary | Resolution and evidence |
| --- | --- |
| Room registry, routes, Reception directory, booking and transfer | The 24 physical rooms derive from the canonical layout. The staff directory overlays live room eligibility under ROS and retains active stays that lose their route. Admission, reservation and transfer destinations recheck eligibility during the write. Operational readiness and valid reservations still gate entry. The room reports test exercises missing, partial, wrong-floor and expired reports, reservation enforcement, and checkout after route loss. |
| Conversation, quote recovery, voice and retry | PAL keeps native and translated intent guards, confirmation targets, recoverable partial quotes, and persistent receipts. A read preserves the open quote and pauses ambiguous approval. Structured compound plans require all approved steps to remain valid. Selective approval still works, and the established independent proposal reports each action's actual result. An exact replay returns the committed result even after another response has advanced the conversation. |
| Learned corrections | The scoped, validated memory correction is passed separately from provider translation. Provider wording remains subject to quantity, negation and unresolved-item checks. The corrected wording still passes PAL catalog validation and produces a preview. |
| Worker permissions | Packing and queue responses retain exact quantities, sizes and owner restrictions. Billing and guest-record questions hit the role guard before the planner can split the request. Housekeeping claim and completion retain confirmation and role checks. Reception approves room readiness after cleaning. |
| Checkout, outbox and historical stays | PAL commits checkout, the folio, session and invitation revocation, email job and cleaning task in the hotel transaction. The scoped PostgreSQL transaction also records durable memory cleanup and the closed-stay guard. SQLite ROS keeps PAL and station reservations together and runs without CORE memory. Resolved deliveries continue to use verified mission identity and dock return. |
| Storage and migrations | Incoming work adds no SQL migrations. CORE keeps migrations `0001`–`0011` and their checksums. Hosted PostgreSQL and on-host ROS SQLite are separate deployment profiles. There is no synchronized, jointly writable PAL state between them. |
| Fixtures and documentation | The family browser verifiers retain English and Hindi flows and add CORE housekeeping before room reuse. Historic Room 1002 verifier removal, browser MuJoCo retirement and inline HTML/text bills remain in place. |

## Teammate preservation matrix

| Category | Evidence or boundary |
| --- | --- |
| M01 · Next.js front desk | Current role navigation and recorded view. Browser MuJoCo has been superseded by ROS 2 and recorded playback. |
| M02 · Catalog and property information | Named bottle sizes, Tea/Chai, sandwiches, complimentary items and authoritative prices remain covered by catalog, PAL and scenario fixtures. |
| M03 · Parsing | Unicode digits, quantities, units and current room IDs remain covered by parser and operational-language fixtures. |
| M04 · State and dashboard | Server-backed role views, revisions, receipts and loading/navigation paths remain in use. |
| M05 · Speech | Browser, editable Wispr and optional Sarvam paths. Real microphone/device and live provider acceptance are owner-operated. |
| M06 · Escalation and staff voice | Service receipt and original wording, translated status and MAYA workflows remain covered. |
| M07 · Build and deployment | Existing Docker web profile, pinned lockfile, separate live-call test build and replay assets retained. |
| M08 · Authentication and invitations | Reception/Worker sign-in, current stay isolation, QR and invitation use, reissue and revocation remain covered. |
| M09 · Worker operations | Claim, prepare, pack and role-scoped progress retained. |
| M10 · Email | Transactional outbox, QR welcome, inline checkout bill, retry and idempotency fixtures. PDF attachment support was previously retired. |
| M11 · Transactions and live calling | PAL remains authoritative. Session/turn replay, database locks and Tavus/Daily mock paths retained. |
| M12 · Quotes | Partial orders, variants, quantities, preparation notes, budgets, substitutions and availability retained. |
| M13 · Lifecycle | Amendment, eligible cancellation, reconciliation, tracking and linked discrepancies remain in the shared order lifecycle. |
| M14 · Accounting | Exact paise, independent folios, room bill, staff cash and simulated online settlement. The Room 203 fixture checks ₹3,500 + ₹270 = ₹3,770. |
| M15 · Dietary safety | Verified facts, uncertainty, conditions and current-price/stock/fact checks retained. |
| M16 · Property and emergency | Property guidance, unsupported scheduling, actual versus hypothetical emergencies and urgent ticket precedence retained. |
| M17 · Authorization and translation | Original transcript, actor/stay checks and contradiction detection precede confirmation. |
| M18 · Confirmations and concurrency | Superseded captures, expired quotes, exact replay and concurrent last-item fixtures retained. |
| M19 · Capture safety | Editable recovery, alternative confidence, confirmation targeting, interruption and echo handling retained. Audible latency needs device testing. |
| M20 · Service tickets | Hold/release, selective approval, ownership, original issue and separate resolution retained. |
| M21 · MAYA/Worker operations | Stock increment, revision, wastage, cash and packing checks continue alongside CORE read-only outlook and Worker housekeeping. |
| M22 · Native operations | Hindi, Gujarati, Marathi and Tamil typed scenarios plus English/Hinglish and Gujarati-English CORE transcripts. Coverage is limited to tested commands and locales. |
| M23 · ROS integration | Ubuntu launcher, live transport, scoped views and local SQLite stations retained. Fixture telemetry and recorded replay have separate evidence. |
| M24 · Room allocation | Canonical layout, scoped fresh reports, historical continuity and retired-room rejection covered by integration and lifecycle fixtures. |
| M25 · Dispatch readiness | Battery, dock, FIFO, only one station reservation, mission/boot/floor checks and recovery retained. Live Gazebo/Nav2 requires the Ubuntu ROS host. |
| M26 · System verification | Existing PAL, Talk, Worker family, scenario, ROS and CORE verifiers retained. See run results below. |

## Local startup and owner acceptance

Install Node.js 22.18+ and Python 3.12+. For the keyless local demo, use a fresh SQLite file and a fresh browser context.

```powershell
Set-Location 'E:\Mhemaan'
npm.cmd ci
$env:PAL_MODE='demo'
$env:PAL_ACCESS_MODE='demo'
$env:PAL_DATABASE_URL=''
$env:PAL_DB_PATH=(Join-Path $PWD '.mehmaan/team-integration-demo.sqlite')
$env:MEHMAAN_CORE_ENABLED='false'
$env:MEHMAAN_SIMULATION=''
npm.cmd run dev
```

Open [the local app](http://localhost:3000). The recorded replay is at [the simulation preview](http://localhost:3000/simulation/preview).

For authenticated CORE, configure a verified development PostgreSQL endpoint in an ignored environment file or private shells. Use `PAL_DATABASE_URL` for the PAL pooler, `PAL_DATABASE_DIRECT_URL` for migration, and `MEHMAAN_CORE_DATABASE_URL` for the separate restricted CORE role. Set `PAL_ACCESS_MODE=hotel`, `PAL_RECEPTION_PASSWORD`, `PAL_WORKER_ACCOUNTS` and `PAL_GUEST_APP_URL=http://127.0.0.1:3000`. Set `PAL_PREINITIALIZED=1` when using provisioned PAL tables and a restricted PAL role. Use an independently verified direct development host for the migration and launcher.

```powershell
Set-Location 'E:\Mhemaan'
py -3.12 -m venv .mehmaan/core-python
& '.mehmaan/core-python/Scripts/python.exe' -m pip install -r brain/requirements.txt
$env:CORE_PYTHON=(Resolve-Path '.mehmaan/core-python/Scripts/python.exe').Path
$developmentHost = Read-Host 'Verified direct development PostgreSQL hostname'
npm.cmd run db:migrate -- --development-host $developmentHost
npm.cmd run dev:core -- $developmentHost
```

The launcher starts Next.js at [127.0.0.1:3000](http://127.0.0.1:3000), the private FastAPI app with `python -m uvicorn brain.main:app --host 127.0.0.1 --port 8051 --no-access-log`, the experience worker with `python -m brain.worker`, and the training worker with `python -m brain.learning.worker`. It sets `MEHMAAN_CORE_ENABLED=true`, `MEHMAAN_CORE_DEV_HOST`, `MEHMAAN_CORE_SERVICE_URL` and a shared ephemeral `MEHMAAN_CORE_SERVICE_TOKEN`. The loopback integration harness provisions its own database using `CORE_TEST_POSTGRES_URL`.

For live ROS, use Ubuntu 22.04 with ROS 2 Humble, Gazebo Fortress, Nav2 and the built workspace. Start `npm run dev:hotel` with a separate SQLite path for acceptance tests, `PAL_DATABASE_URL` empty, and the launcher’s local bridge configuration. [ROS setup and walkthrough](../../ROS2%20Simulation/README.md#run-the-authenticated-hotel)

1. In isolated Reception, Worker and Guest browser contexts, sign in, check into a ready room and scan or open its one-use invitation. Verify the welcome QR and checkout email with an approved test destination or a mock.
2. In VAANI, place a multilingual order with an ambiguous product and a complimentary item. Correct one line, ask the bill before confirmation and check that a bare assent leaves the quote open. Explicitly confirm and inspect quantity, paise, receipt and stock.
3. Select a payment method, check Worker packing and assignment, then verify delivery progress, collection and dock release using a current mock bridge or approved ROS simulator. Reconcile the final folio and settle using simulated payment.
4. Check out, verify the old guest account closes, confirm memory cleanup or durable pending status, complete Worker cleaning and Reception inspection, and check that the next guest starts with independent records.
5. In MAYA, check stock and tomorrow’s outlook. Open Neural Overview, Training Laboratory, Memory Explorer, Brain Evolution, Digital Twin and AI Governance. Run a scenario, inspect any model candidate evidence, and exercise approval and rollback in a disposable scope.

## Manual publication

Run after reviewing the local commit. The ancestor check stops publication if `origin/main` advances beyond the reviewed history.

```powershell
Set-Location 'E:\Mhemaan'
git branch --show-current
git status --short --branch
git show --no-patch --format=fuller integration/mehmaan-core-team-merge
git fetch origin
if ($LASTEXITCODE -ne 0) { throw 'Fetch failed' }
git log --oneline integration/mehmaan-core-team-merge..origin/main
git merge-base --is-ancestor origin/main integration/mehmaan-core-team-merge
if ($LASTEXITCODE -ne 0) { throw 'Integrate the new remote changes and rerun affected checks before publication' }
git push -u origin integration/mehmaan-core-team-merge
```

Open a pull request in `24CS008Mishri/Mehmaan` from `integration/mehmaan-core-team-merge` to `main`. Review required approvals, CI and automatic deployment settings first. Use a merge commit when branch policy supports it to retain the integrated history. If production readiness is still pending, leave the pull request open. Recovery before publication uses the two local safety branches and the original `main`. After publication, use a reviewed revert through the repository's pull request workflow.

## Manual deployment

The linked Vercel web project is `mehmaan`. Use a reviewed Preview deployment before promoting the PAL web app. Configure its separate Neon database, pooled PAL connection, role settings, HTTPS guest origin, and any Resend, Sarvam, Groq, OpenRouter or role-scoped Tavus settings listed in [the environment template](../../.env.example). Keep `MEHMAAN_SIMULATION` empty for hosted PAL. Run [the existing database tooling](PHASE_00_INFRASTRUCTURE.md#environment-and-commands) only against the confirmed target after checking endpoint identity, role grants, backups and credential rotation. This integration used a disposable loopback fixture. The highest applied production version is unknown.

CORE is intentionally gated in Vercel production. A hosted CORE deployment requires a separately validated release configuration, a persistent authenticated Python service, separately supervised experience and training workers, restricted database roles and private signed model storage. Configure `MEHMAAN_ARTIFACT_ROOT` or the protected `MEHMAAN_ARTIFACT_SHARED_ROOT`, `MEHMAAN_ARTIFACT_SHARED_WRITER`, `MEHMAAN_ARTIFACT_CACHE_ROOT` and `MEHMAAN_ARTIFACT_TRUST_KEY`. Verify rollback and model signature/checksum before use. The SQLite ROS hotel is its own profile and requires verified end-to-end simulator acceptance on Ubuntu.

After an owner-operated deploy, verify the deployed landing page, Reception and Worker entry points, isolated invitation and recorded preview. For an approved CORE environment, check authenticated sidecar `/health`, scoped web `/api/core/health`, experience-worker heartbeat, training progress and artifact availability. Verify degraded behavior in staging with the sidecar isolated. To roll back the web release, revert or restore the previous known-good Vercel deployment. For model rollback, use the recorded governance version. Keep applied migrations intact and use the approved recovery plan if data restoration is required.

## Verification results

- The final Vitest suite passed **471 tests** with the loopback PostgreSQL fixture. The opt-in transcript benchmark ran separately and scored **28/28** focused and **70/72** held-out, with zero unauthorized mutations. Both held-out misses come from an unresolved bottle size and the dependent edit.
- All **19 Python tests** passed. The production Webpack build, TypeScript typecheck, ESLint and isolated lockfile install passed. The install reported a deprecation warning for the pinned ESLint version.
- Fresh PostgreSQL migrations passed concurrency, checksum, forced RLS, restricted role and legacy record checks. A separate fixture upgraded migration 0010 to 0011, preserved its serialized PAL record and reran migrations idempotently. PostgreSQL PAL and CORE hotel verifiers passed isolation, order and housekeeping receipts, redacted activity and restart persistence.
- The PAL and Talk browser verifiers passed, including guest ordering, billing, role isolation, recorded playback, voice fallback and post-commit recovery. The default Worker browser passed invitation, inline email, checkout, housekeeping and room reuse. Both the English and Hindi family browsers passed simulated ₹2,660 settlement, mocked bridge delivery and return, Worker maintenance, checkout, housekeeping and next-guest isolation. The 33 scenario tests verified the ₹3,770 Room 203 folio and multilingual guest and Worker workflows.
- The final dashboard verifier passed all six tabs with persisted evidence, Digital Twin isolation, model evaluation and governance, automatic candidate learning, missing-artifact fallback, corrected VAANI interpretation, stay transfer, memory cleanup, next-occupant isolation, restart and CORE outage fallback. MAYA outlook and Worker task claims passed with real fixture receipts. Windows memory pressure interrupted earlier browser runs. Live ROS, real microphone input and live providers require owner acceptance.
- The standalone recorded Gazebo replay passed at 1440 px and 390 px. It verified all 24 room labels, the measured collection pose, pause, follow, seek to dock and return to the hotel view, with zero PAL requests or page errors.
- The Tavus/Daily mock verifier passed guest ordering and settlement, MAYA stock preview and exactly-once mobile confirmation, and both desktop and mobile layouts. The browser and backend provider guards observed no live provider requests.
- The staged source and outgoing local history were scanned for common credential formats. The only match was a synthetic database URL in a configuration test. Runtime files, editor settings, fixture databases and private model artifacts are outside the merge. Exposed Neon credential rotation and production migration state remain owner checks.

Verification logs and browser screenshots are in the ignored `.mehmaan/team-integration/` folder. The CORE verifier writes its detailed evidence under `.mehmaan/phase3-evidence/`. GitHub push and production deployment were not performed.
