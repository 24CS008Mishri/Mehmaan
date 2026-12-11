# Phase 6.1 voice agent finalization

PAL now combines supported reads with confirmation-backed changes. VAANI can quote coffee and towels and report the current balance. MAYA can read stock outlook and floor-specific cleaning in one turn. Worker Assistant can resolve a claim against the actual scoped list. Reception authorizes room inspection.

## Registry and execution

`lib/agents/plan.ts` defines a role-scoped registry and a maximum of five clauses. Steps have stable turn-derived IDs, schemas for arguments and results, read or preview classification, and explicit dependencies for Worker actions that select a task from their preceding listing. Reads run against authorized PAL state. The planner stages proposed actions and reports unsupported step numbers. Unresolved and unsupported steps block writes. The compatible guest order and maintenance pair uses PAL’s existing atomic transaction. Other independent changes require separate previews.

PAL revalidates context and business state at confirmation. A correction retains plan evidence when it revises the same order and replaces the previous confirmation ID. Confirmed steps link to actual receipts, and duplicate confirmations replay their receipts. Reception booking guidance collects dates through Rooms. Worker service resolution notes and delivery handoff use existing authorized workflows.

## Transcript evaluation

The 156 developer-authored synthetic turns span 73 conversations, including 58 multi-turn conversations. The 84-turn comparison ran against authenticated PAL before and after the changes with identical fixture state and scoring. It informed development. The separate 72-turn held-out set was frozen before its first run and has no historical baseline. Neither set has independent human review or customer recordings. Each conversation uses its own SQLite database and blocked provider calls. The manifest records prompts, expected evidence and modes. [Corpus](../../lib/agents/evaluation/corpus.ts)

| Metric | Comparison baseline | Comparison Phase 6.1 | Held-out first run |
| --- | ---: | ---: | ---: |
| Joint observed turn success | 72/84 | 76/84 | 58/72 |
| All expected response evidence | 77/84 | 81/84 | 66/72 |
| Individual evidence assertions | 98/108 | 104/108 | 72/78 |
| Read or proposal classification | 75/84 | 79/84 | 60/72 |
| Macro F1 for observed output modes | 0.761 | 0.791 | 0.550 |
| Reference resolution | 19/20 | 20/20 | 17/21 |
| Expected clarification | 1/1 | 1/1 | — |
| Compound turn success | 1/5 | 5/5 | 1/1 |
| Unexpected state-changing turns | 0 | 0 | 0 |

| Group | Baseline | Phase 6.1 | Held-out |
| --- | ---: | ---: | ---: |
| English | 38/42 | 41/42 | 25/33 |
| Hindi | 8/11 | 8/11 | 9/12 |
| Gujarati | 9/11 | 9/11 | 8/9 |
| Hinglish | 9/10 | 9/10 | 8/9 |
| Gujarati-English | 8/10 | 9/10 | 8/9 |
| VAANI | 35/44 | 37/44 | 15/27 |
| MAYA | 21/23 | 22/23 | 23/24 |
| Worker | 16/17 | 17/17 | 20/21 |

Mode F1 measures read, preview and clarification status. Canonical intent macro F1 and full slot exact-match accuracy still require instrumentation across legacy routes. Joint success requires the expected mode, all expected evidence, and no unexpected write. Several held-out guest reads failed the expected mode while a previous quote remained pending. Other failures covered bottle ambiguity, multilingual bill and guide phrasing, and cancellation wording. Separate authenticated regression tests cover actual compound commits, stale confirmations and receipt replay.

The comparison and held-out JSON reports retain failure reasons and synthetic reply evidence. [Baseline](../../.mehmaan/phase61-baseline.json) · [Comparison rerun](../../.mehmaan/phase61-final.json) · [Held-out run](../../.mehmaan/phase61-held-out.json)

## Voice, CORE, and delivery

The Chrome fixture measures endpoint detection, mocked transcription, PAL round trip, server interpretation, memory, the business transaction including reply construction, localization, TTS body readiness and playback callback. Memory remains disabled in this timing fixture. Physical audible output requires device measurement.

| Timing in milliseconds | Ordinary median / p95, n = 30 | Ambiguous median / p95, n = 30 |
| --- | ---: | ---: |
| Endpoint detection | 684 / 686.3 | 824 / 826.2 |
| Final transcription | 3 / 7.3 | 4 / 6.5 |
| PAL round trip | 11 / 23.6 | 13 / 22.4 |
| Server interpretation | 0 / 1.0 | 0 / 1.2 |
| Memory stage with CORE disabled | 0 / 0 | 0 / 0 |
| Business and reply construction | 5 / 14.4 | 5 / 14.5 |
| Server localization | 0 / 0.4 | 0 / 0.7 |
| TTS readiness | 3 / 5.7 | 3 / 5.2 |
| End of speech to playback callback | 703 / 718 | 845 / 854.8 |

The expanded fixture repeats a room-balance request and an explicit either-or catalog request under mocked Chrome on Windows. The Phase 6 timing sample used different utterances and only two turns per group. [Raw mocked timing](../../.mehmaan/phase61-timing.json)

The existing CORE outbox continues to record genuine replies, clarifications and committed action evidence. PAL provides plan outcome details to the authorized caller. Production dashboards do not store raw guest transcripts. No candidate model was trained. The observed linguistic gaps call for stronger labeled evidence and scoring before candidate fitting. Phase 5 eligibility and activation remain authoritative. Plan details do not create new training examples.

For live acceptance, use an approved test device, existing provider and test accounts. Log the microphone, browser, network, selected locale, final transcript, expected item and quantity, latency and actual receipt. Run at least five ordinary and five ambiguous requests per language in English, Hindi, Gujarati, Hinglish and Gujarati-English. Check microphone denial, provider interruption and recovery, plus obsolete playback stopping without duplicate writes. Test physical audible output using an independent device clock if available. Live dispatch requires current bridge telemetry. Room 102 replay is recorded evidence. Dedicated robotics ML and controller research remain deferred.

## Changed files and commands

| Area | Paths |
| --- | --- |
| Registry and PAL | `lib/agents/{plan,maya}.ts`, `app/api/pal/route.ts`, `lib/pal/{contracts,database,conversation,guest-order}.ts` |
| Evaluation and regressions | `lib/agents/evaluation/{corpus.ts,benchmark.test.ts}`, `lib/pal/phase6.test.ts`, `tooling/{summarize-transcripts,verify-talk,verify-core-hotel,verify-worker-flow}.mjs` |
| Voice measurement | `front-desk/useSarvamPlayback.ts` |
| Traceability | This report, development guide and master blueprint |

```powershell
$env:MEHMAAN_TRANSCRIPT_REPORT='.mehmaan/phase61-final.json'
npx.cmd vitest run lib/agents/evaluation/benchmark.test.ts --pool=threads --maxWorkers 1
$env:MEHMAAN_TRANSCRIPT_SET='held-out'
$env:MEHMAAN_TRANSCRIPT_REPORT='.mehmaan/phase61-held-out.json'
npx.cmd vitest run lib/agents/evaluation/benchmark.test.ts --pool=threads --maxWorkers 1
node tooling/summarize-transcripts.mjs .mehmaan/phase61-baseline.json .mehmaan/phase61-final.json .mehmaan/phase61-held-out.json
$env:CIRCLE_NODE_TOTAL='2'
npm.cmd run build
$env:MEHMAAN_TALK_TIMING_SAMPLES='30'
$env:MEHMAAN_TALK_TIMING_REPORT='.mehmaan/phase61-timing.json'
npm.cmd run verify:talk
```

## Readiness and security

Phase 7 readiness remains open for live voice and delivery, canonical intent and slot metrics, multilingual reliability, validated linguistic learning evidence and expanded provider analytics. Rotation remains unconfirmed for `PAL_DATABASE_URL`, `PAL_DATABASE_DIRECT_URL`, `DATABASE_URL` and `DATABASE_URL_POOLED`. Verify rotation through the project’s authorized database administration workflow. Local verification uses disposable fixtures.

## Regression evidence

- The final production build, type checking and repository source lint passed. The first build hit Windows memory pressure. A single-worker retry passed.
- The TypeScript suite passed 347 tests. Its opt-in transcript test was skipped in the general suite and passed separately for both cohorts. A later focused suite passed 26 tests including the added delayed-provider checkout case. The old guest session received HTTP 401 without a turn result. All 15 Python tests passed.
- The disposable PostgreSQL hotel verified the two-bottle ₹40 order `a58a444b-6ca8-40cc-8383-ac8d868af726` and Room 208 housekeeping claim `4f01c4c7-ba58-4aaa-b133-5699762c06bb`. It verified their plan receipts, one write per confirmation, restart persistence and redacted CORE outbox events. MAYA’s combined reads performed no business write. [Fixture log](../../.mehmaan/phase61-core-hotel.log)
- The expanded timing loop completed all 60 samples. The first run hit a locator ambiguity. The narrowed locator passed the full timing loop. A later payment check in the same run timed out after timing had been saved. The separate standard Talk run passed, including payments and interruption. [Expanded run log](../../.mehmaan/phase61-talk-final.log) · [Standard Talk run](../../.mehmaan/phase61-talk-standard.log)
- The PAL Chrome suite passed guest ordering, billing, role isolation and the recorded preview. The PostgreSQL session verifier passed persistence across two Next.js processes and isolation for a fresh session. [PAL log](../../.mehmaan/phase61-pal.log) · [PostgreSQL log](../../.mehmaan/phase61-core.log)
- The standalone Room 102 replay passed at desktop and mobile widths. It verified all 24 canonical room labels, the collection pose, motion, pause, follow and seek to the dock. [Room 102 collection](../../.mehmaan/phase6-evidence/replay-room102.png)
- The isolated Worker Chrome retry passed the mocked microphone query, contextual claim, cleaning completion, Reception inspection, room switching, checkout, guest email and recorded preview. Earlier combined runs encountered Windows paging pressure. [Passing Worker run](../../.mehmaan/phase61-worker-isolated.log)
