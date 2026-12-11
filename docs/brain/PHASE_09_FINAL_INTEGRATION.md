# Phase 9 final integration

VAANI recognizes native Hindi Wi-Fi wording and returns the configured front-desk guidance when the current password is unavailable. MAYA recognizes Gujarati stock and tomorrow phrasing, including the possessive attached to the catalog label. Worker Assistant recognizes the romanized second-floor phrase and clears eligible task references when a floor is unclear. The existing confirmation ID, task version and actor checks cover execution.

The previously inspected 28-turn Phase 6.2 set is a regression fixture. It passed 28/28 after the changes. The previous 72-turn set passed 69/72. Two older expectations ask for a quote before the guest chooses a bottle size. The third expects specific wording for a correctly denied cross-room request. Neither run observed an unexpected business mutation. The fixtures have no independent speaker review. The Phase 6.2 published benchmark remains historical. There is insufficient eligible evidence for a new linguistic candidate. [28-turn report](../../.mehmaan/final-phase62-regression.json) · [72-turn report](../../.mehmaan/final-phase61-regression.json)

Implementation spans `brain/simulation.py`, migration 0011, `app/api/core`, PAL routing and language helpers, the existing CORE dashboard, its status indicator, and the isolated verifier. The canonical hotel and its simulator routes continue using the checked-in layout and geometry.

The fixture trained all four existing model families. It automatically fit recommendation v2 from 14 eligible synthetic feedback rows. On the same 896-example independent synthetic test fold, v2 average precision was 0.8294 compared with active v1 at 0.8315 and the item-popularity baseline at 0.5637. The fixture verified rejection of v2, then approved and activated a passing fixture v3 and rolled back to v1. It verified artifact checksums, dataset lineage and recovery of a leased evaluation. No model state changed outside the disposable fixture. [Model and memory evidence](../../.mehmaan/phase3-evidence/mehmaan_core_test_101d81624fde4b66/results.json)

For two CORE-enabled local HTTP turns, the measured memory stage was 464.8 ms before teaching and 469.3 ms on a successful correction lookup. Interpretation took 8.3 ms and 1.2 ms. Each value is a single server observation with loopback PostgreSQL and a CORE sidecar. Browser callback latency and audible playback are separate measurements. The previous 60-sample mocked Chrome benchmark used CORE memory disabled. [Voice methodology](PHASE_06_2_INTELLIGENCE_STABILIZATION.md#learning-voice-and-privacy)

The final Talk smoke run recorded median end-of-speech to playback callback of 739 ms ordinary and 719 ms ambiguous, with two mocks per group and CORE memory disabled. These utterances and sample sizes differ from the 60-sample fixture. PAL and Talk passed Chrome desktop and mobile workflows with mocked speech. A matched browser playback comparison with memory enabled remains open. [PAL browser log](../../.mehmaan/final-pal.log) · [Talk browser log](../../.mehmaan/final-talk.log)

The integrated browser and API fixture verified all six CORE tabs with loaded evidence, mobile keyboard and WebGL fallback, MAYA’s scenario read, simulation key reuse, same-scope access and cross-scope denial. The PostgreSQL hotel fixture verified a ₹40 water order and Room 208 housekeeping claim with actual receipts, duplicate confirmation replay and persistence. The existing governance suite verified scope isolation, restricted privileges, late writes after checkout, durable cleanup and recovery. [Dashboard and governance log](../../.mehmaan/final-core-dashboard-retry.log) · [Hotel log](../../.mehmaan/final-core-hotel.log) · [PostgreSQL session log](../../.mehmaan/final-core-postgres.log)

The final Webpack production build, type checking, lint across 241 source paths, 350 TypeScript tests and 19 Python tests passed. The opt-in transcript benchmark was skipped in the general TypeScript suite and run separately for both regression sets. Earlier browser attempts found overly broad fixture locators, then a Training Laboratory failure when an automatic feedback dataset lacked the generator’s episode list. The final fixture passed with the expected dataset lineage and mounted evidence views. The build regenerated `next-env.d.ts` during verification and its original tracked imports were restored. [Build log](../../.mehmaan/final-build.log) · [TypeScript log](../../.mehmaan/final-vitest.log) · [Python log](../../.mehmaan/final-python.log)

The Worker browser fixture passed mocked speech, task selection and claim, room switching and checkout. The separate Room 102 recorded replay passed desktop and mobile checks with zero PAL requests, including play, pause, follow, seek and return to the hotel view. A live ROS bridge and physical delivery hardware were unavailable to this verification. [Worker browser log](../../.mehmaan/final-worker.log) · [Recorded replay log](../../.mehmaan/final-replay.log) · [Demonstration screenshots](FINAL_DEMONSTRATION_GUIDE.md)

```powershell
# Run after starting the disposable database and setting CORE_TEST_POSTGRES_URL.
node node_modules/vitest/vitest.mjs run --pool=threads --maxWorkers 1
.mehmaan/core-python/Scripts/python.exe -m unittest brain.tests.test_memory brain.tests.test_hotel_layout brain.tests.test_experiences brain.tests.test_simulation brain.learning.test_learning brain.learning.test_continuous
npm.cmd run typecheck
$sourceFiles = @(git -c core.quotepath=false ls-files --cached --others --exclude-standard | Where-Object { $_ -match '\.(?:[cm]?js|jsx|[cm]?ts|tsx)$' -and (Test-Path -LiteralPath $_ -PathType Leaf) } | Sort-Object -Unique)
node node_modules/eslint/bin/eslint.js --max-warnings 0 --no-warn-ignored -- @sourceFiles
$env:MEHMAAN_TRANSCRIPT_SET='phase62'
$env:MEHMAAN_TRANSCRIPT_REPORT='.mehmaan/final-phase62-regression.json'
node node_modules/vitest/vitest.mjs run lib/agents/evaluation/benchmark.test.ts --pool=threads --maxWorkers 1
$env:MEHMAAN_TRANSCRIPT_SET='held-out'
$env:MEHMAAN_TRANSCRIPT_REPORT='.mehmaan/final-phase61-regression.json'
node node_modules/vitest/vitest.mjs run lib/agents/evaluation/benchmark.test.ts --pool=threads --maxWorkers 1
```

Credential rotation is still unconfirmed. The project owner must confirm `PAL_DATABASE_URL`, `PAL_DATABASE_DIRECT_URL`, `DATABASE_URL` and `DATABASE_URL_POOLED` through authorized Neon administration. Local verification uses disposable PostgreSQL and blocked provider calls. Hosted artifact availability, device microphone testing, provider latency, live delivery telemetry and real-world model validation remain release checks. Dedicated robot ETA ML, RL, new robot scheduling and controllers remain deferred.

[Demonstration and startup](FINAL_DEMONSTRATION_GUIDE.md)
