# Phase 6.2 intelligence stabilization

VAANI now answers stay-scoped reads during a pending order while retaining the same confirmation ID. A read pauses generic assent. The guest can explicitly confirm the full quote, use its button, or name an exact catalog item when the quote contains only that item. Unavailable variants still require clarification. PAL revalidates inventory, scope and expiry on confirmation. Checkout, transfer, emergency handling and receipt replay continue through the existing handlers.

## Phase 6.1 failure review

These are the 14 unsuccessful turns in the inspected 72-turn regression set. All ran as authenticated guests in Room 102, Reception, or a Worker with tasks in Rooms 207, 208 and 302. Expected and observed outcomes are from the original fixture. [Original results](../../.mehmaan/phase61-held-out.json) · [Regression rerun](../../.mehmaan/phase62-regression.json)

| Dialogue.turn and request | Authorized context | Expected and original outcome | Root cause and correction |
| --- | --- | --- | --- |
| 1.2 Bring a bottle of water | Guest after hotel guide read | Expected a one-bottle quote. Asked for bottle size. | `guest-order.ts` correctly found two variants. Preserve clarification and flag the fixture label. |
| 1.3 Change it to two | Guest with unresolved size | Expected a two-bottle quote. Still asked for size. | Quantity alone cannot resolve the size. Preserve clarification and retain the scoped choice. |
| 2.2 How much is still due on my room bill? | Guest with tea and towels preview | Expected ₹0 read. Returned ₹0 with pending status. | `conversation.ts` conflated the answer with the retained quote. Return a read while preserving the pending ID. |
| 2.3 Where has my order reached? | Same preview with zero committed orders | Expected no matching order. Returned that answer with pending status. | Apply the read policy to delivery lookup. |
| 3.2 Actually leave it | Guest with three towels preview | Expected cancellation. Repeated the quote prompt. | `guest-order.ts` decline grammar missed the leading repair marker. Strip it before exact decline matching. |
| 3.3 Can I have the checkout time? | Guest after attempted decline | Expected 11 AM read. Returned 11 AM with pending status. | The previous decline failed. Separate guide answers from pending confirmation. |
| 5.3 वाई फाई का नाम क्या है? | Guest with two coffees preview | Expected Wi-Fi network read. Returned it with pending status. | Add native guide normalization and preserve the quote as separate state. |
| 6.2 मेरे कमरे का बिल कितना है? | Guest with two water bottles preview | Expected ₹0 read. Returned the localized balance with pending status. | Separate localized balance reads from the pending quote. |
| 6.3 चेक आउट का समय बताइए। | Same guest and pending preview | Expected 11 AM read. Returned localized checkout time with pending status. | Normalize native policy wording in `guest-read.ts` and mark the guide branch as a read. |
| 7.3 ચેક આઉટ કેટલા વાગ્યે છે? | Guest with corrected three coffees preview | Expected 11 AM read. Returned localized checkout time with pending status. | Normalize native policy wording and retain the proposal separately. |
| 8.3 Mere room ka balance kya hai? | Guest with corrected one coffee preview | Expected balance read. Returned it with pending status. | Classify the balance query as read-only. |
| 9.2 Room 207 ma coffee મોકલો | Room 102 guest with towels preview | Expected room scope denial. Returned a Gujarati denial with pending status. | Mark the scope boundary as read-only. The rerun still fails the older regex because it omits the localized equivalent of “current stay.” |
| 13.3 No, cancel | Reception after stock receipt preview | Expected proposal cancellation. Returned a generic help reply. | Shared decline grammar in `languages.ts` accepted the individual words but missed the phrase. |
| 19.3 No, cancel | Worker after contextual claim preview | Expected proposal cancellation. Returned general queue help. | Expand the same bounded decline grammar for Worker. |

## Evaluation

The previous holdout is now a regression set. A separate synthetic, developer-authored set of 28 turns in 12 conversations was frozen before behavior changes. The scope is a focused five-language sanity check, with nine multi-turn conversations and examples for each role. The baseline and implementation use identical response expectations and isolated authorized SQLite fixtures. Neither dataset uses recorded guest speech or independent speaker review. [Fresh manifest](../../lib/agents/evaluation/phase62.ts)

| Group | Fresh baseline | Fresh Phase 6.2 |
| --- | ---: | ---: |
| All turns | 15/28 | 25/28 |
| VAANI | 8/19 | 18/19 |
| MAYA | 3/4 | 3/4 |
| Worker | 4/5 | 4/5 |
| English | 6/8 | 8/8 |
| Hindi | 3/5 | 4/5 |
| Gujarati | 1/4 | 3/4 |
| Hinglish | 2/5 | 4/5 |
| Gujarati-English | 3/6 | 6/6 |

The prior 72-turn set moved from 58/72 to 69/72. VAANI moved from 15/27 to 24/27, MAYA from 23/24 to 24/24 and Worker from 20/21 to 21/21. Zero unexpected state changes were observed. The three fresh failures were a Hindi Wi-Fi password request during a quote, a Gujarati stock outlook, and a romanized floor phrase that caused the Worker to preview the first task of a broader list. The Worker case had no confirmation or mutation. Review the destination in the shown preview. [Fresh baseline](../../.mehmaan/phase62-baseline.json) · [Fresh final](../../.mehmaan/phase62-final.json)

An in-process evaluation observer records selected PAL branches, validated proposal action types, outcome, classification and exact catalog slots. No HTTP switch enables it and the production dashboard receives only aggregate synthetic measurements. The final fresh run had 26/28 exact semantic intent sets and macro F1 of 0.919 over nine observed or expected labels. F1 is the mean of per-label `2 × true positives / (expected + observed)` with multi-intent turns counted under each label. Precision and recall were 1.0 for authorization, bill, cancel, claim, delivery and housekeeping. Forecast and guide each had precision 1.0 and recall 0.5. Order had precision 8/9 and recall 8/8. Exact SKU and quantity and joint intent plus SKU and quantity were both 7/7 on annotated order previews. These metrics do not cover every PAL slot. Contextual follow-up passed 3/4, expected clarification 1/1 and complete compound turns 2/2. Canonical traces were unavailable in the pre-change baseline. End-to-end confirmation, replay and checkout are separate regression tests.

## Learning, voice and privacy

The existing consented correction pipeline now records schema-versioned, text-free order labels with catalog item and quantity for explicit misinterpretation or a changed choice. The schema also reserves reasons for unavailability, missing context and transcription errors. These reserved categories have no automatic collection path. Existing digest-based correction retrieval, subject scope, expiry, eligibility and approval remain authoritative. The existing character TF-IDF model takes text and fits a bounded set of PAL classes. The observed failures mostly concern layered context or slots that its feature contract cannot represent. There is insufficient eligible, independently split labeled text to justify a Phase 6.2 linguistic candidate. The existing governance regression exercised fitting and approval with synthetic fixture models. It rejected recommendation version 2, then approved, activated and rolled back passing version 3 inside the disposable fixture. [Governance fixture results](../../.mehmaan/phase3-evidence/mehmaan_core_test_c12c6473757078fd/results.json)

The existing 60-sample Phase 6.1 mocked benchmark recorded median callback latency of 703 ms ordinary and 845 ms ambiguous, with CORE memory disabled. Neural Overview shows the synthetic transcript metrics and explicitly labeled historical mocked timing separately from recent operational activity. Live microphone, provider and bridge telemetry remain unverified.

With local PostgreSQL and the CORE sidecar enabled, the same coffee request took 457.4 ms in the memory stage before an explicit correction and 451.8 ms when the stored correction was retrieved. The preceding interpretation stage took 7.1 ms and 1.4 ms respectively. Each value is one HTTP turn. The memory stage includes the scoped database read and any CORE intent assistance. These timings capture server work only. A matching memory-enabled Chrome playback benchmark remains open. [Memory-enabled server timing](../../.mehmaan/phase3-evidence/mehmaan_core_test_c12c6473757078fd/results.json)

On an approved test device, run the same scenario in English, Hindi, Gujarati, Hinglish and Gujarati-English. Ask for two coffees and check the final transcript, quantity, item and spoken quote. Ask for the current bill while the quote is pending and expect a scoped balance and zero purchases. Say a bare yes and expect a request for explicit confirmation. Confirm the coffees and verify one receipt. Request an unspecified water bottle and expect a size question. Interrupt the spoken reply and verify it stops without executing an action. Record the locale, browser, microphone, actual transcription, synthesized playback and callback or audible latency for each trial. [Live procedure](PHASE_06_1_VOICE_AGENT_FINALIZATION.md#voice-core-and-delivery)

Database credential rotation remains unconfirmed. The project owner must confirm rotation through the authorized Neon workflow before remote verification. Phase 7 readiness remains open for those operational checks and the unresolved linguistic cases. [Security scope](PHASE_06_1_VOICE_AGENT_FINALIZATION.md#readiness-and-security)

## Reproduction

```powershell
$env:MEHMAAN_TRANSCRIPT_SET='phase62'
$env:MEHMAAN_TRANSCRIPT_REPORT='.mehmaan/phase62-final.json'
node node_modules/vitest/vitest.mjs run lib/agents/evaluation/benchmark.test.ts --pool=threads --maxWorkers 1
$env:MEHMAAN_TRANSCRIPT_SET='held-out'
$env:MEHMAAN_TRANSCRIPT_REPORT='.mehmaan/phase62-regression.json'
node node_modules/vitest/vitest.mjs run lib/agents/evaluation/benchmark.test.ts --pool=threads --maxWorkers 1
node tooling/summarize-transcripts.mjs .mehmaan/phase62-baseline.json .mehmaan/phase62-final.json .mehmaan/phase62-regression.json
```

## Regression verification

- The default TypeScript suite passed 341 tests. All nine tests in the database suite passed when rerun with PostgreSQL enabled. The opt-in transcript benchmark passed in its dedicated runs. Type checking and all 15 Python tests passed. [TypeScript log](../../.mehmaan/phase62-vitest.log) · [PostgreSQL tests](../../.mehmaan/phase62-pg-vitest.log) · [Python log](../../.mehmaan/phase62-python.log)
- Repository-source lint passed with 239 Git source paths supplied to ESLint. The broad scan failed on the Windows host. Webpack initially ran out of memory and Turbopack could not read `brain/artifacts`. The production Webpack build passed with the resource settings below. [Production build](../../.mehmaan/phase62-build-limited.log)
- PAL, Talk and Worker passed in Chrome. The standalone recorded replay passed at 1440 and 390 px, including room labels, collection pose, pause, follow and seeking to the dock. The Talk smoke run used mocked microphone and speech providers. [PAL](../../.mehmaan/phase62-pal.log) · [Talk](../../.mehmaan/phase62-talk.log) · [Worker](../../.mehmaan/phase62-worker.log) · [Recorded replay](../../.mehmaan/phase62-replay.log)
- The loopback hotel fixture verified the two-bottle ₹40 order and the Room 208 housekeeping claim, including one write per confirmation, receipt replay, restart persistence and redacted CORE activity. A separate run verified PostgreSQL session persistence and new-session isolation across two Next.js processes. [Hotel fixture](../../.mehmaan/phase62-core-hotel.log) · [Session fixture](../../.mehmaan/phase62-core-postgres.log)
- The API-only CORE fixture passed consented correction evidence and reuse, stay isolation, withdrawal and expiry, checkout cleanup, artifact integrity, and Phase 5 governance. Windows required manual cleanup of this fixture's child processes at its restart points. [CORE fixture](../../.mehmaan/phase62-core-phase5.log)

```powershell
npm.cmd run typecheck
node node_modules/vitest/vitest.mjs run --pool=threads --maxWorkers 1
.mehmaan/core-python/Scripts/python.exe -m unittest brain.tests.test_memory brain.tests.test_hotel_layout brain.tests.test_experiences brain.learning.test_learning brain.learning.test_continuous
$phase62Source = @(git -c core.quotepath=false ls-files --cached --others --exclude-standard | Where-Object { $_ -match '\.(?:[cm]?js|jsx|[cm]?ts|tsx)$' -and (Test-Path -LiteralPath $_ -PathType Leaf) } | Sort-Object -Unique)
node node_modules/eslint/bin/eslint.js --max-warnings 0 --no-warn-ignored -- @phase62Source
$env:CIRCLE_NODE_TOTAL='2'
$env:NEXT_TELEMETRY_DISABLED='1'
$env:UV_THREADPOOL_SIZE='2'
$env:NODE_OPTIONS='--max-old-space-size=768 --v8-pool-size=1'
node --require ./tooling/block-pal-network.cjs node_modules/next/dist/bin/next build --webpack
npm.cmd run verify:pal
npm.cmd run verify:talk
node tooling/verify-worker-flow.mjs
node .mehmaan/phase6-replay.mjs
# Set CORE_TEST_POSTGRES_URL for a disposable loopback PostgreSQL cluster.
npm.cmd run verify:core:hotel
npm.cmd run verify:core
node node_modules/vitest/vitest.mjs run brain/database.test.ts --pool=threads --maxWorkers 1
$env:CORE_PYTHON=(Resolve-Path '.mehmaan/core-python/Scripts/python.exe').Path
$env:OPENBLAS_NUM_THREADS='1'
node tooling/verify-core-phase3.mjs --api-only --phase5
```
