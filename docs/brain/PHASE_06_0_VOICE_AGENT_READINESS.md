# Phase 6.0 — Voice-agent readiness audit

This document records the original baseline. The same six audited failures are covered by `lib/pal/phase6.test.ts`. Phase 6 includes the resulting changes, verification evidence and remaining limits. [Phase 6 implementation and verification](PHASE_06_ADVANCED_VOICE_AGENTS.md)

MEHMAAN’s next priority is reliable multilingual conversation for VAANI, MAYA and Worker Assistant. The current stack already produces grounded single-workflow actions. The largest gaps are typed conversational context across workflows, incomplete handling of compound requests, and uneven mixed-language intent recognition. The existing 24-room hotel, three configured floor-local robots and delivery replay support the application demonstration.

## Voice architecture and provider boundaries

| Stage | Current implementation and boundary |
| --- | --- |
| Capture and captions | The main Talk UI uses browser microphone permission, `getUserMedia`, echo cancellation and `MediaRecorder` for the Sarvam path. It negotiates WebM/Opus, MP4 or Ogg/Opus where supported. `SpeechRecognition` or its prefixed equivalent supplies provisional captions and a browser-only input path. Browser APIs and permissions vary by device and origin. |
| Endpointing | The main Sarvam path combines an amplitude gate at 0.024 with caption updates and turn-specific silence delays. A final ordinary phrase waits about 820 ms. Incomplete phrases can wait 5.5 seconds. A final explicit confirmation can wait 450 ms. The timeout values come from `turn-end.ts`. Manual Done speaking is available. This is heuristic endpointing. |
| Final transcription | `/api/stt` validates the upload, locale and recording format, then sends a completed clip to Saaras v4 REST with `codemix`. Resumed recordings can produce multiple sequential requests. A single failed clip can recover with a final browser transcript. The UI can preserve partial text and offer editing or retry. Interim browser captions do not drive writes. |
| Language | Auto mode adopts the first qualifying substantive returned locale at confidence 0.72 or higher when supplied. The current rule treats missing confidence as eligible. The UI keeps the detected locale until reset or explicit selection. ASCII Romanized turns skip pre-translation, so their handling relies on local rules and eligible interpretation helpers. |
| Understanding | `/api/pal` normalizes text and resolves intent, catalog aliases, quantities, rooms, order references and confirmations through PAL rules. Optional Sarvam Translate v1 handles eligible turns and replies with protected placeholders for amounts and identifiers. Optional Groq defaults to `llama-3.3-70b-versatile` and supplies bounded JSON hints for selected guest orders, wrap-up, inventory and dispatch. PAL validates hints against schemas and eligible catalog or fleet objects. |
| Context and execution | PAL persists a session-scoped conversation, typed drafts, receipts, focused order choices and cached turn results. Guest authorization binds to the active stay. CORE can retrieve permitted preferences or corrections before PAL interprets the action. Tool proposals are revalidated under the PAL transaction. |
| Reply and playback | PAL builds text using templates, operational state and vetted guide content. Configured Sarvam TTS returns a complete MP3 via `/api/tts`. VAANI uses Bulbul v4 Flash for the four core modes. MAYA and Worker Assistant use the staff Bulbul v3 voice map for those modes. Additional mapped locales use v3. Browser speech synthesis and an explicit English-audio option are available where appropriate. Voice availability depends on the installed browser voices and locale mapping. |
| Interruption and lifecycle | Hands-free audio closes capture during the reply and reopens after playback. Stop speaking, cancel capture, end conversation, navigation and session invalidation have explicit cleanup paths. Playback controls support interruption by the user. Continuous acoustic barge-in and incremental audio output are future work. |
| Wispr and video | Wispr writes into the browser’s editable draft through its desktop dictation workflow. The PAL Talk path submits with Send. There is no direct Wispr SDK integration in this path. Optional Tavus Echo/Daily video requires an explicit start, provider credentials and separate session setup. PAL supplies the authoritative reply text. |

The app ships browser capture, playback and provider adapters. This audit exercised installed Chrome with dependency mocks. A physical microphone, native caption recognition, real Sarvam and Groq calls, Wispr desktop insertion, Tavus audio, and additional browsers were outside the measured fixture.

Source entry points include `front-desk/Pal.tsx`, `front-desk/ManualSarvamInput.tsx`, `front-desk/turn-end.ts`, `app/api/stt/route.ts`, `app/api/tts/route.ts`, `app/api/pal/route.ts`, `lib/pal/language.ts` and `lib/voice/languages.ts`. Agent logic lives in `lib/pal/conversation.ts`, `lib/intelligence/operations.ts`, and `lib/pal/worker-assistant.ts`. Phase 0–5 reports provide the existing data, model, checkout and dispatch evidence. [PAL setup and voice verification](../pal.md) · [Phase reports and ownership](DEVELOPMENT_GUIDE.md)

### Languages by stage

| Language | Recognition path in code | Understanding and response evidence |
| --- | --- | --- |
| English | `en-IN` browser hint or Saaras REST | Deterministic request parsing and local templates. English guest and Worker turns exercised. |
| Hindi | `hi-IN` browser hint or Saaras REST | Hindi aliases, number handling and local templates. The Devanagari coffee quote passed. |
| Gujarati | `gu-IN` browser hint or Saaras REST | Gujarati aliases, number handling and local templates. Gujarati water and mixed Gujarati-English multi-item quotes passed. |
| Hinglish | Hindi provider locale with code mixing and a separate app reply mode | Romanized guest requests often resolve locally. The fixture found a partly normalized preference, an English cancellation reply and a missed MAYA forecast intent. |
| Switching in conversation | Manual selector and initial automatic detection | Mixed words can work inside a turn. Dynamic per-turn locale switching and Gujarati-English speech accuracy remain unverified. |

## Agent capability audit

**VAANI.** The guest flow supports selected greetings and follow-ups, multi-item quotes, quantity and item repair, explicit order confirmation, eligible amendments and cancellation, payment options, current-stay order and delivery queries, service and emergency escalation, hotel-guide answers, preferences and dietary filtering. It asks for missing quantities or item choices in supported paths. Follow-ups resolve against session objects such as the pending order, last reply, recent eligible orders or a specific offered item. Dietary and allergy claims use catalog facts and uncertainty wording. Preferences can retain an awkward literal phrase. Multi-item drafts still use a single order workflow, and mixing unrelated work can cause one clause to be dropped or misclassified. Unsupported requests typically return clarification, a role-appropriate answer or Reception guidance. There is no general-purpose conversation planner.

**MAYA.** The staff flow reads authorized inventory and operational facts, previews supported inventory changes, reports occupancy and readiness, handles supported cash workflows, and reports order, complaint and fleet status. Financial details stay in existing folio, payment and accounting paths. Inventory restock estimates use recorded allocation history and require coverage. Actual demand-model runs are explicit shadow comparisons in Predictive Operations, while spoken stockout guidance follows deterministic evidence and fallback rules. Reviewed anomalies and floor workload are deterministic. Room reservation, housekeeping claim, readiness inspection and maintenance mutations use their existing authorized UI and PAL commands. The audit found no general multi-step reservation, housekeeping or financial orchestration in the voice turn.

**Worker Assistant.** It draws on authorized order and service queues, claims, urgency, packing details and fleet status. It can disambiguate eligible orders, provide a shift overview, guide interrupted-mission recovery and link to the relevant dashboard. Claim, resolve, load, handoff and room-cleaning confirmations remain on explicit Worker controls. The dedicated housekeeping queue uses separate data, and the voice responder receives orders, service requests and fleet information without the housekeeping queue. MAYA and Worker Assistant observe shared PAL state. There is no agent-to-agent delegation or shared private VAANI memory.

## Isolated transcript probes

These were finalized text inputs through the real loopback PAL endpoint using hotel-mode role sessions and a disposable SQLite database. Sarvam, Groq and CORE were disabled, no provider requests were permitted, and no physical delivery ran. Room 102 held the fixture stay. Room 208 was checked out to produce one pending cleaning task. One towel order was deliberately confirmed to test a prior-order reference. The cancellation stayed a preview.

| Input | Role | Observed understanding and proposed action |
| --- | --- | --- |
| Mujhe do coffee chahiye. | VAANI | Correct two-coffee quote for ₹180, awaiting confirmation. |
| मुझे दो कॉफ़ी चाहिए। | VAANI | Correct two-coffee Hindi quote for ₹180, awaiting confirmation. |
| બે પાણીની બોટલ મોકલો. | VAANI | Correct two-water-bottle Gujarati quote for ₹40, awaiting confirmation. |
| Send me two towels. | VAANI | Correct complimentary two-towel quote, awaiting confirmation. A follow-up asking for three correctly updated the draft. |
| Coffee without sugar chahiye. | VAANI | One coffee at ₹90, with the raw note `without sugar chahiye`. Semantically useful with a normalization defect. |
| Ek cheese sandwich aur two coffees bhej do. | VAANI | One Sandwich and two Coffees at ₹330, awaiting confirmation. The quote uses the catalog name “Sandwich.” |
| બે coffee અને એક પાણીની બોટલ મોકલો. | VAANI | Two coffees and one water bottle at ₹200, awaiting confirmation. |
| Pehle wala order cancel karo. | VAANI | Correctly proposed cancelling the one existing three-towel order. Reply was English. Multiple-order ordinal resolution remains unverified. |
| Kal water bottles ka stock sufficient rahega? | MAYA | Returned 80 in stock. It did not answer tomorrow’s sufficiency or say forecast evidence was missing. |
| Which floor has the most pending housekeeping tasks? | MAYA | Reported all open work by floor and picked ground in a tie. The fixture’s only housekeeping task was on the first floor. |
| Order two coffees and request two towels. | VAANI | Partial-order clarification, no proposal or write. |
| Order two coffees and fix the air conditioner. | VAANI | Asked for another menu item and did not surface the maintenance intent. |
| Check available rooms and reserve an eligible room. | MAYA | Listed available rooms and skipped the reservation clause. No reservation was created. |
| Check water bottle stock and suggest a restock quantity. | MAYA | Asked for a stock-change quantity. This read/advice request should have reported inventory and forecast evidence or an insufficiency reason. |
| Show pending housekeeping tasks and claim an eligible task. | Worker Assistant | Reported the general queue in Room 102. The Room 208 cleaning task stayed pending. |
| Which floor has the most pending housekeeping tasks? | Worker Assistant | Reported the same general queue. “What requests are waiting?” correctly found the waiting Room 102 request. |

[Fixture harness](../../.mehmaan/phase60-utterances.mjs) · [Machine-readable transcript results and Server-Timing](../../.mehmaan/phase60-utterances.json)

## Measured voice timing

The local Chrome verifier substituted microphone input, caption events, STT and TTS. It exercised the actual client state transitions, HTTP PAL route and playback callback. Two ordinary and two ambiguous turns yielded the following milliseconds. These small-sample p95 values are observed fixture statistics.

| Stage | Ordinary median / p95 | Ambiguous median / p95 |
| --- | ---: | ---: |
| Endpoint delay | 780 / 832 | 830 / 836 |
| Final transcription, capture submission to PAL request | 7 / 7 | 12 / 15 |
| PAL response round trip | 39 / 42 | 47 / 48 |
| PAL reply ready to playback start, including mocked synthesis | 12 / 17 | 6 / 6 |
| Last speech marker to playback start | 837 / 897 | 894 / 898 |

For the five recorded browser server-timing samples, interpretation ranged from 0.0–0.7 ms, business processing from 5.8–31.2 ms and localization from 0.5–0.7 ms. Business processing includes PAL state access and action/reply handling. The current marks do not split actual capture duration, upstream LLM, CORE memory retrieval, tool execution, reply generation or upstream synthesis. The playback callback is a browser event. Physical time to first audible output was not measured. Endpoint waiting dominated this controlled run. It is the first target for measurement with real devices and provider calls.

The Chrome suite passed hands-free turns, manual and interruption controls, fallback behavior, mocked Wispr draft entry, mobile and desktop layouts, and zero video starts or Tavus/Daily network attempts. It ran on loopback using the production build completed in Phase 5 and a disposable database. [Chrome timing and browser verification](../../.mehmaan/phase60-talk.log)

## Shared intelligence and safety

| Area | Authority and remaining gap |
| --- | --- |
| Facts, price and quantity | Curated property guide and server catalog, stock, item identity and financial rules supply facts. Ambiguous catalog matches and sensitive food conditions need explicit verification. Provider hints cannot set prices or arbitrary commands. |
| Replays and partial failure | PAL uses turn IDs and separate write request IDs. Existing proposals can contain several known actions, and the transaction validates the resulting state before commit. Cross-domain plans have no dependency graph or per-step receipt model. The transcript fixture confirmed that its unsupported compound requests added no reservation, service ticket or cleaning claim. |
| Permissions and payments | PAL derives role and stay from the session, validates action contracts, checks active state and revalidates stock, order, folio and intended payment before a write. Video and spoken claims cannot substitute for payment evidence. Guest-private data stays in its authorized view. |
| Stale and closed stays | Phase 3.1 supplies transactional closed-stay guards, session revocation and durable cleanup. Staff sees redacted aggregates. Transfers keep the stay with a fresh room context. The phase reports contain the existing race, outage and retry evidence. |
| Provider and prompt input | Groq gets narrowly scoped context and returns validated hints. A structured response can still be semantically wrong. Compound adversarial and cross-turn tests belong in the next acceptance corpus. The STT/TTS route handlers check provider settings and input shape without checking a PAL role themselves. Review endpoint rate limits, authorization and abuse quotas before a wider provider-enabled rollout. |
| CORE scope and coupling | CORE retains scoped facts, retrieval evidence, operational predictions, validated experiences and governance. VAANI consumes memory, MAYA consumes operational reports, and Worker Assistant mostly consumes PAL queue/fleet state. Locale interpretation, context focus and reply routing remain uneven across these paths. Share versioned read projections and tool contracts with role-specific access and the existing checkout boundary. |

### Existing model contribution

| Family | Actual role in voice |
| --- | --- |
| Intent | The trained character n-gram classifier can provide narrow, gated intent assistance and abstention. PAL remains responsible for item and quantity extraction. Exact corrections and deterministic parsing explain many successful guest turns. |
| Recommendation | The trained ranker can score compatible synthetic/development contexts. Real hotel stays can use consented preferences and deterministic eligible-item ordering. The audit did not measure a speech-quality lift from model ranking. |
| Demand | Random-forest inference and artifact validation operate in explicit MAYA shadow runs with compatible inputs. Natural forecasts can use operational baseline evidence. The associated outcome measures recorded allocations. |
| Anomaly | The approved model family exists in the lab. Hotel anomalies currently use deterministic and staff-reviewed rules because required hotel features are incomplete. |

Phase 5 automatic fitting remains synthetic recommendation-only. Hosted shared storage, real-world evaluation, and data coverage for the other model families are open. Any new fitting should follow a measured conversational failure and a suitable independent dataset.

## Minimal robot integration

Confirmed orders already enter PAL order state. Existing payment, Worker claim, route, stock, and load gates determine dispatch. The canonical floor and robot mapping is shared, but mapped floors and modeled rooms do not establish that every room has a verified delivery route. The application should communicate the actual available order/mission phase and distinguish recorded replay, assigned delivery and stale or interrupted reports. Completion needs the existing controlled handoff. Where no route or fresh status exists, report the constraint and use the authorized Worker or Reception path with the same order ID. The 6.5 scope uses the existing ROS 2 and MuJoCo foundation and Three.js geometry, with Room 102 replay as evidence. Controller redevelopment, robot ETA ML, advanced scheduling and robot anomaly models are deferred research.

## Voice-first implementation sequence

| Phase | Deliverable and acceptance focus |
| --- | --- |
| **6.1 — Context and natural conversation** | Introduce versioned, role-scoped turn context with explicit active task, named referents, clarification state and expiry. Improve repair, follow-ups and unsupported-clause feedback. Use confirmed facts and PAL receipts for replies. Start with previously discussed orders, MAYA stock advice and Worker housekeeping discovery. Verify stale drafts and turn replay. |
| **6.2 — Multilingual understanding and speech quality** | Build a role-tagged English/Hindi/Gujarati/Hinglish corpus, including Gujarati-English code switching and Latin transliterations. Score slot accuracy, task completion, endpoint behavior and reply language separately. Add normalization and per-turn language policy behind existing adapters. Collect consented speech for an authorized provider evaluation where available. |
| **6.3 — Multi-intent and tool execution** | Use a bounded typed plan with intent and slots per clause, explicit references and dependency ordering. Ask one targeted clarifying question where needed. Group compatible atomic PAL writes, use explicit confirmation for consequential steps, and revalidate authorization and versions at commit. Use stable step IDs and preserve per-step receipts and rollback or recovery outcomes. No direct database execution from model output. |
| **6.4 — Latency and interruptions** | Instrument capture, endpoint decision, upload/provider STT, interpretation, CORE, transaction, reply localization, TTS and actual playback. Establish a live device baseline with existing provider accounts. Prioritize endpoint tuning, bounded parallel read-only work and cancellable audio. Trial a server-side streaming relay only when measured throughput and correctness justify it. |
| **6.5 — Existing delivery integration** | Exercise confirmed Room 102 order through existing Worker and simulator dispatch, status, completion and recovery. Display unsupported room or missing telemetry status honestly and route to a human worker where eligible. |
| **Future — Digital Twin, Neural Command Centre and verification** | Extend simulations and the shared dashboard from verified voice/task traces. Verify role, privacy, latency, failure and cross-agent behavior end to end before further visual work. |

Phase 6.1 can start with existing dependencies and provider-free text fixtures. Phase 6.2 and 6.4 need permitted microphone/device access and the existing server-side Sarvam credentials for live comparisons. Groq is optional for hint evaluation, Tavus/Daily for opt-in video and Wispr Flow for desktop dictation checks. Synthetic tests need no real credentials. Preserve the existing PAL/CORE split, replace brittle turn-level routing incrementally, and compare behavior before adopting another framework.

## Verification and blockers

- The authenticated transcript run recorded 19 probes and checked resulting order, reservation, service and cleaning state. The initial harness sent an empty transcript for a control-only cancel turn and received the expected validation error. Omitting the transcript on that control made the full fixture pass.
- Chrome’s mocked Talk verifier passed. Its timings cover this Windows machine and the fixture’s dependency mocks.
- The complete TypeScript suite passed 322 tests after configuring the disposable loopback PostgreSQL connection and CORE Python executable. The first run passed 321 and skipped the Python-worker integration because the executable was unset. All 15 Python tests passed separately.
- The separate Worker browser verifier timed out on the ground-floor preview, first waiting for its canvas and then waiting for the preview heading on retry. Both attempts stopped before reaching the Worker voice step. The authenticated transcript probes and Worker unit tests passed for the behaviors described above. [First Worker browser attempt](../../.mehmaan/phase60-worker.err) · [Worker browser retry](../../.mehmaan/phase60-worker-retry.err)
- Live stage timings, physical speech accuracy, code-switching quality and provider-supported browser behavior remain unmeasured. Phase 6.1 can proceed from the verified transcript gaps while the real-audio baseline is prepared.

Use an existing local production build or run `npm.cmd run build` before the Chrome verifiers. The transcript harness and captured evidence are in the ignored local `.mehmaan` folder.

```powershell
node .mehmaan/phase60-utterances.mjs
npm.cmd run verify:talk
node tooling/verify-worker-flow.mjs
$env:CORE_TEST_POSTGRES_URL = 'postgresql://phase3admin@127.0.0.1:55443/postgres'
$env:CORE_PYTHON = (Resolve-Path .mehmaan/core-python/Scripts/python.exe).Path
$env:OPENBLAS_NUM_THREADS = '1'
npm.cmd exec -- vitest run --maxWorkers 1
& $env:CORE_PYTHON -m unittest brain.learning.test_continuous brain.learning.test_learning brain.tests.test_hotel_layout brain.tests.test_experiences brain.tests.test_memory
```
