# MEHMAAN CORE Phase 3

VAANI uses stay-scoped preferences and validated correction examples inside the existing PAL workflow. The Memory Explorer and teaching sandbox are at `/core/memory`. Phase 3 targets the verified development environment.

[Phase 3.1](PHASE_03_1_MEMORY_LIFECYCLE.md) adds immediate checkout revocation and durable automatic deletion of stay-scoped personalization. Returning-guest restoration requires verified durable identity and explicit consent.

## Start

1. Use the Phase 2 environment and dependencies. Confirm the direct hostname for the authorized Neon development branch. Apply migration 0005 with `npm.cmd run db:migrate -- --development-host <direct-development-host>`.
2. Start `npm.cmd run dev:core -- <direct-development-host>`. Open the existing VAANI guest view and enable **Stay preferences** to use personal memory. Sign in as Reception to open the Memory Explorer and Training Laboratory.
3. Keep `MEHMAAN_CORE_VAANI_MODE=shadow` to log compatible predictions while serving baseline order. Set it to `development` to allow eligible reordering. `MEHMAAN_CORE_DEMO_PERSONA` and optional `MEHMAAN_CORE_DEMO_HOUR` describe a synthetic fixture and are read only in demo scope.
4. Run `npm.cmd run build`, then `npm.cmd run verify:core:phase3` against a disposable loopback PostgreSQL cluster. Supply its admin URL for the `/postgres` database via `CORE_TEST_POSTGRES_URL`. The Windows browser fixture can use Chrome at its standard path or `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. Use `-- --api-only` to skip browser checks. The harness provisions a uniquely named test database, an isolated runtime role and a separate artifact directory, and writes local evidence under `.mehmaan/phase3-evidence/`. Use a disposable cluster with local trust authentication for repeated fixture runs.

See [Phase 2](PHASE_02_INITIAL_LEARNING.md) for reproducible dataset generation, CPU training and artifact layout. Local runtime readiness depends on the artifact, its checksum and compatible dependencies. The Training Laboratory displays unavailable active artifacts. Generate and approve a compatible artifact in the assigned development scope, or provision the exact trusted artifact with its registered digest. Shared object storage is a future deployment decision.

## Storage and authorization

Migration 0005 extends `brain_memories` with a scoped key, version, and last retrieval evidence. PAL's current session check binds authenticated hotel guests to the active stay. A pseudonymous stay reference is scoped by RLS. A browser demo uses a pseudonymous subject derived from its isolated demo scope, stay and active synthetic guest. Same-room check-in for a different stay yields a different subject. Returning guests and cross-stay consent require a verified identity model before support can be added.

Guests can opt in, inspect, correct and delete their eligible preferences, or clear stay memory and disable future use. Reception can see authorized redacted operational telemetry and its isolated teaching records. Worker sessions cannot access the Phase 3 memory APIs. The Python service receives trusted scope and subject headers from Next.js through the private service token. Restrictive subject RLS also protects private rows from queries missing subject context. Hotel and demo provenance are set from trusted scope.

| Type | Data and retention |
| --- | --- |
| Conversation | Versioned interpreted order slots and an exact lookup digest. Previews expire after ten minutes. |
| Episodic | Rendered recommendation evidence, explicit or confirmed feedback, and one-item confirmed order observations. Exposure and amendments expire after ten minutes. |
| Preference | Explicit preferred item or language. Three consecutive confirmed orders for the same item can establish a separate short-lived observed preference. Changed evidence invalidates it and an explicit preference has priority. |
| Semantic | Controlled topic references to the authoritative property guide. PAL continues to resolve the current answer from the guide. |
| Procedural | A validated single-item order correction with canonical quantity, locale, evidence, and scope. |
| Operational | Bounded observations derived from committed, validated stock consumption. |

Guest memory expires within seven days and demo and teaching records expire within one day, with shorter bounds for conversation and exposure. Subject reads remove expired records and the worker sweeps remaining expired records through a scoped, fixed SQL function. Withdrawal deletes eligible subject records. Minimized event and experience evidence persists separately for auditing. The service stores no raw audio, arbitrary transcripts or payment credentials. Corrections use keyed normalized-phrase digests, and synthetic recommendation training features contain no guest identity. Hotel memory can stop being accessible at checkout before the expiry sweep runs.

## VAANI decision path

| Integration point | Behavior |
| --- | --- |
| PAL turn initialization | Reads memory for an authenticated, consenting guest with bounded service calls. Saved results remain attached to the guest turn. |
| Intent | Uses the approved Phase 2 estimator only for supported PAL interpretations in selected guest classes. Inference must agree with PAL and meet the uncalibrated score gate of 0.75. PAL resolves the slots and the action, and unsupported requests and safety cases continue through the regular flow. The teaching sandbox exercises the original synthetic multilingual wording. The guest path constructs minimized linguistic input from validated catalog features. |
| Corrections | Captures the original canonical observation, distinguishes changed choices, checks canonical item and quantity, and validates the sandbox order through PAL. Uses exact phrase and locale retrieval and checks applicability before proposing a fresh confirmation. Role, permission, dietary and emergency checks remain active. Contradictory corrections require deletion and an explicit new correction. |
| Recommendations | PAL filters catalog eligibility, availability, stock and quantity. Budget combinations, explicit exclusions, dietary and allergy paths retain PAL ranking. Ranking uses saved preference evidence and compatible model results only for eligible unconstrained choices. The eligible snapshot is checked again at apply time. |
| Feedback | Records generated options, their order, baseline order, model prediction IDs, versions and scores when available, and fallback evidence. The rendered guest card acknowledges exposure. Likes, dismissals and directly linked, confirmed PAL selections record outcomes. A unique subject/exposure/item key makes retries idempotent. |

The recommendation schema is Phase 2 version 1. It uses hour, catalog item, synthetic persona, catalog price, stock, preference and recent orders. The development ranker can score the compatible subset of a mixed offer and reorder it only among its baseline positions. Explicit saved preferences can prioritize an eligible item across that offer. Actual hotel guests have no synthetic persona, so they use PAL baseline or development preference ranking. A missing artifact, incompatible input or timed-out service retains the usable PAL response. Explanations use actual stored evidence and avoid presenting a model probability as a calibrated confidence.

## Explorer and endpoints

The graph uses Three.js perspective rendering, orbit, zoom, pan and raycast selection. The keyboard-accessible memory list opens the same inspector and remains usable if WebGL fails. The inspector shows metadata, version, basis, related event, expiry and observed retrieval reason. Graph movement responds to changes in record version or the recorded retrieval timestamp. Relaxed rendering draws only when data, size, controls, focus or bounded event animation changes. Reduced motion applies to camera focusing and event animation.

The design references were used for graph exploration and inspector layout. [Neo4j Enterprise Studio](https://neo4j.com/product/enterprise-studio/) · [Kineviz](https://kineviz.com/platform) · [Linear](https://linear.app/)

| Endpoint | Authorization and contract |
| --- | --- |
| `GET /api/guest-memory` | Active guest only. Returns consent, scoped memories, supporting evidence and eligible catalog identifiers. |
| `POST /api/guest-memory` | Same-origin, authenticated JSON. Supports consent, preference, deletion, delivery acknowledgment, offer feedback and interpretation feedback. |
| `GET /api/core/memory` | Reception only. Returns the caller's isolated synthetic teaching graph records. |
| `POST /api/core/memory` | Reception only. Supports PAL preview, canonical validation, sandbox preference entry and deletion. Teaches from observed previews and has no hotel-state write path. |
| `GET /api/core/overview`, `/activity` and `/activity/stream` | Scoped redacted CORE activity, including real writes, retrievals, exposures, feedback and prediction activity. |
| `POST /api/core/lab/jobs` | Existing role and same-origin checks. A train job with `include_feedback: true` requests a development recommendation candidate using eligible explicit recommendation evidence. |

The fitting adapter admits only synthetic feedback with compatible recorded features, removes duplicate signatures and excludes contradictory labels. It requires six distinct examples per label. Those rows enter the training fold and the original synthetic held-out fold gates the resulting candidate. Training, evaluation and model activation are separate recorded steps. The isolated demonstration exercises the insufficient-data response. Exact correction digests are usable for retrieval and remain ineligible as intent text training inputs.

## Embedding decision

The structured implementation uses exact preference and correction keys, active scope filters, review and expiry checks, fixed retrieval limits and a versioned hotel guide reference. The multilingual MiniLM candidate documents 384-dimensional output and broad multilingual coverage. A pinned offline benchmark on hotel terminology and Hindi, Gujarati, English and Hinglish paraphrases has yet to establish incremental value. Phase 3 therefore leaves vector storage and its dependencies out of migration 0005. [Multilingual MiniLM model card](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2)

## Verification and next phases

The isolated PostgreSQL and Chromium run used fixture `mehmaan_core_test_8991e206c36a515c`. It trained and activated intent v1 and recommendation v1 from the reproducible Phase 2 synthetic configuration. The held-out synthetic metrics were 0.8354 intent macro F1 and 0.8315 recommendation average precision. The recorded coffee prediction scored 0.8423 in 157.2 ms during this request. The recommendation score is an uncalibrated ranking signal.

| Scenario | Verified result |
| --- | --- |
| Personalization | An opted-in coffee preference produced Coffee then Tea. Two eligible items received real model scores. Coffee acceptance linked to prediction `d6d941f9-2c16-4e1b-93ec-398486b762b1`, feedback `5db4e9f1-9d9a-477b-8265-d2eed9230854` and experience `34c971af-1537-42b3-9b69-4b91ed8aac25`. Duplicate submissions returned the same feedback memory. A separate confirmed selection produced feedback `145f5261-7dce-4794-a8a8-ff0713184dfb` and the committed inventory movement produced an operational memory. |
| Teaching | “Moonrise special” initially lacked order slots. An explicit correction produced memory `80deec52-42a8-473b-925f-98825cbc548c` and experience `4bc137fa-1201-4c3f-a3a6-9cf11fcd95fc`. Repeating it showed the two-coffee confirmation preview. A changed choice left the correction intact. |
| Intent | The model agreed with PAL on the English and Hindi order probes. The Gujarati and Hinglish phrasings in this fixture remained unsupported. Emergency, allergy and billing probes remained on the PAL path. This small probe set measures coverage and safety behavior for those cases. |
| Isolation | The worker was denied both APIs. Reception's teaching graph excluded private hotel guest data. Closing a stay invalidated the old guest's access and the next occupant of the same room saw an empty memory view. A separate demo guest could not read, delete or send feedback for the first guest's records. |
| Reliability | The preference survived a restart of Next.js and the Python service. An unavailable artifact preserved the eligible preference-based suggestion. A Python outage preserved the PAL baseline. The runtime role could not see private records without a subject, the expiry function removed the expired preference, and withdrawal cleared the remaining eligible stay memories. |
| Browser | Orbit, zoom, camera reset, inspector selection, retrieval animation, navigation cleanup, and a 390-pixel-wide WebGL-disabled keyboard flow passed. An idle sample measured 130 browser animation callbacks over approximately 1,007 ms with zero additional renderer draws. This measures the on-demand idle behavior. |

[Machine-readable evidence](../../.mehmaan/phase3-evidence/mehmaan_core_test_8991e206c36a515c/results.json) · [Memory Explorer](../../.mehmaan/phase3-evidence/mehmaan_core_test_8991e206c36a515c/memory-explorer.png) · [Teach the Brain](../../.mehmaan/phase3-evidence/mehmaan_core_test_8991e206c36a515c/teach-the-brain.png) · [VAANI preferences](../../.mehmaan/phase3-evidence/mehmaan_core_test_8991e206c36a515c/vaani-preferences.png) · [Neural Overview](../../.mehmaan/phase3-evidence/mehmaan_core_test_8991e206c36a515c/neural-overview.png) · [Mobile fallback](../../.mehmaan/phase3-evidence/mehmaan_core_test_8991e206c36a515c/memory-mobile-fallback.png)

The combined PAL and CORE suite passed 166 tests with the disposable PostgreSQL and Python worker checks enabled. The Python suite passed 10 tests. Type checking, the production build and the isolated production-server browser fixture passed. Lint passed with local evidence and the existing generated agent-hook runtime excluded. The existing voice browser suite passed with mocked microphone, STT and TTS, Wispr draft input, and mobile and desktop layouts. Its exact-text assertions were synchronized with the existing PAL copy for the order receipt, complimentary towels and simulated payment. All verification writes were confined to local fixtures. [Voice regression log](../../.mehmaan/phase3-talk-final.log)

Phase 4 can reuse committed inventory observations and scoped activity. Phase 5 needs reviewed data eligibility, independent hotel evaluation, durable shared artifacts, calibration, and supervised comparison of candidate versions. Correction-assisted order proposals currently use a conservative English-text boundary. Returning-guest memory, approximate multilingual correction matching, real-guest recommendation model fitting, and automated model promotion remain outside this rollout.
