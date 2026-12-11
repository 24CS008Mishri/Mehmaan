# MEHMAAN CORE — Master Blueprint

The final local implementation uses the existing six-tab Neural Command Centre and adds a seeded operational Digital Twin. The consolidation also resolves the three failures inspected in the Phase 6.2 transcript set. [Digital Twin](docs/brain/PHASE_07_DIGITAL_TWIN.md) · [Command Centre](docs/brain/PHASE_08_NEURAL_COMMAND_CENTRE.md) · [Final integration](docs/brain/PHASE_09_FINAL_INTEGRATION.md) · [Demonstration guide](docs/brain/FINAL_DEMONSTRATION_GUIDE.md)

Phase 6.2 documents VAANI proposal safety, multilingual stabilization, canonical evaluation and the limits of current learning evidence. [Phase 6.2 report](docs/brain/PHASE_06_2_INTELLIGENCE_STABILIZATION.md)

The Phase 6.1 implementation report tracks the PAL planner, multilingual evaluation, voice measurement and remaining acceptance gates. [Phase 6.1 report](docs/brain/PHASE_06_1_VOICE_AGENT_FINALIZATION.md)

**Purpose:** Complete cross-account handoff for the existing MEHMAAN project. Upload this file to the ChatGPT conversation where the actual project is being developed. Ask that assistant to reconcile it with its current repository knowledge and produce an implementation-ready Codex prompt.

**Repository:** https://github.com/24CS008Mishri/Mehmaan  
**Reviewed branch:** `main` (repository inspection in the original conversation, December 2026).  
**Project identity:** MEHMAAN — A Self-Learning Agentic AI Hotel Operating System with Intelligent Robotic Service Automation.  
**Status:** This document is a proposed upgrade, not a report that the upgrade is already implemented. The original review inspected the repository tree, documentation, dependencies and selected source files; it did not execute the project or its tests. Recheck the current branch and working tree before implementing. This handoff preserves the substantive ideas and interactive prototype behavior in the conversation, not its literal chat rendering or executable chat widgets. All example figures are illustrative unless measured by the actual system.

---

## 1. Non-negotiable vision and user decisions

MEHMAAN is a multilingual voice-agent platform for hotel operations. VAANI, MAYA and Worker Assistant are the primary development focus. The existing robot simulation supports order delivery and status demonstrations. Robot controller redevelopment, ETA learning, advanced scheduling and robot anomaly models are deferred research. [Phase 6.0 readiness audit](docs/brain/PHASE_06_0_VOICE_AGENT_READINESS.md) · [Phase 6 implementation and verification](docs/brain/PHASE_06_ADVANCED_VOICE_AGENTS.md)

Continuous learning uses versioned eligibility and scoped benchmark comparisons. Candidate preparation can run automatically on eligible synthetic development feedback. Activation and rollback remain governed actions. [Phase 5 continuous learning and AI governance](docs/brain/PHASE_05_CONTINUOUS_LEARNING.md)

Checkout immediately revokes the closed stay's personal memory access and queues durable stay-memory cleanup. The next occupant receives an isolated VAANI session. Long-term restoration requires verified guest identity and explicit consent. Preserve required operational records and general learned knowledge through stay cleanup. Keep lifecycle code modular. [Phase 3.1 lifecycle and retention](docs/brain/PHASE_03_1_MEMORY_LIFECYCLE.md)

The physical MEHMAAN property has 24 guest rooms. Ground floor index 0 contains 101–108, first floor index 1 contains 201–208, and second floor index 2 contains 301–308. Reception, guest, staff, worker and robot integrations use the canonical registry. Canonical training and future Digital Twin scenes reuse the existing Three.js architectural model. Guest-specific memory belongs to the authenticated guest and stay. Checkout-triggered VAANI memory cleanup and cross-guest isolation remain Phase 3 acceptance requirements. [Phase 2.5 architecture and compatibility](docs/brain/PHASE_02_5_HOTEL_STANDARDIZATION.md)

The user approved all seven intelligence ideas and wants them genuinely implemented in the existing website. VAANI and MAYA must continuously learn from hotel experiences. Begin with actual training and operational integration, not a frontend-only mock. The Neural Command Centre must be as interactive, immersive and 3D as practical using **Three.js**, already used in the project. The judges should be able to interact with agents, teach the brain, initiate training, create unexpected scenarios, inspect evidence and verify improvements. Every displayed learning indicator, metric, animated connection and decision explanation must be grounded in backend activity or explicitly marked as a simulation. No fake statistics, decorative random activity presented as intelligence, fabricated accuracy, or scripted success passed off as learning.

Preserve existing working guest/staff/worker workflows, multilingual speech, confirmations, inventory, billing, access control, robotic simulation, payments and tests. The brain advises or acts only through the existing authoritative hotel workflows. Do not rebuild the website from scratch or introduce an unnecessary replacement LLM. Keep actual model parameter learning distinct from memory retrieval, deterministic rules and LLM reasoning. The project should visibly demonstrate all four: remembering, learning, predicting and safe action.

## 2. Existing repository context

MEHMAAN is a multilingual, voice-first front desk for India's small hotels, originally described as a Scaler × Wispr Flow Hackathon Small Business track project. VAANI serves guests; MAYA helps reception/staff; a worker assistant handles operational requests and fleet information. The robot is a **simulated** delivery robot, not a deployed physical robot.

| Layer | Existing technology / behavior |
|---|---|
| Frontend | Next.js App Router, React, TypeScript, Tailwind CSS, Three.js |
| Backend | Next.js Node runtime, Zod contracts; common `POST /api/pal` for voice, typed and dashboard commands |
| Data | SQLite local (`.mehmaan/pal.sqlite`), optional pooled PostgreSQL via `PAL_DATABASE_URL` |
| Voice | Browser speech recognition, Wispr Flow editable dictation, optional Sarvam STT/TTS/translation |
| Interpretation | Local rules/templates/catalog logic; optional bounded Groq interpretation |
| Video | Optional Tavus and Daily; explicit video initiation |
| Robotics | MuJoCo WebAssembly, browser Web Worker, Three.js viewport, waypoint routes |
| Testing | Vitest, Playwright-based verification, lint, TypeScript checks |
| Deployment | Docker Compose local; Vercel with PostgreSQL supported |

Observed dependency snapshot: Next 16.3.4, React 19.2.8, Three 0.186.0, MuJoCo 3.14.0, TypeScript 5.9.3, Zod, pg. Verify versions against current package.json rather than upgrading automatically.

Existing operations: guest hotel questions, room-service requests and amendments, budget/dietary filters, complaints/emergencies, payment selection, room bill, check-in/out, stay-scoped QR/code access, email outbox, staff request queue, inventory receipt/wastage/pricing, accounting, worker claim/prepare/load, robot assignment, tracking, collection and return. Demo mode uses isolated browser-session sample hotel state; hotel mode has role/stay authorization. Local browser simulator may stop when its owning tab closes; recovery is already supported. Do not claim a cloud worker controls existing browser physics unless implemented and tested.

### Key source locations and integration opportunities

| File | Current behavior / upgrade hook |
|---|---|
| `README.md`, `docs/pal.md`, `package.json` | Ground current capabilities, setup and verification |
| `app/api/pal/route.ts` | Authenticated common command endpoint; collect committed events/receipts/outcomes, request IDs and timing; preserve contracts |
| `lib/pal/conversation.ts` | `applyTurn`, pending confirmations, idempotent turn results, corrections, emergency/dietary flows; retrieve scoped memory and capture validated correction examples |
| `lib/pal/guest-recommendations.ts` | Existing catalog availability/exclusion/budget logic and `recommendationRank` sorting; introduce learned ranking only after hard constraints |
| `lib/pal/database.ts` | `withDatabase`, sessions, serialized state in `payload TEXT`; extend persistence with structured event tables and transactional outbox rather than repeatedly scanning state snapshots |
| `lib/pal/access.ts` | Session/actor authorization, `viewState`, `runAction`; must remain authoritative |
| `lib/pal/language.ts`, `lib/voice/*` | Language interpretation and optional Groq; validated examples and confidence-aware fallback |
| `lib/operations.ts` | State reducer, order phases, FIFO queue and recovery; operational event collection |
| `lib/pal/maya-inventory.ts`, `lib/pal/maya-operations.ts` | MAYA stock and operational suggestions, approval flows |
| `lib/inventory.ts`, `lib/billing.ts`, `lib/accounting.ts` | Inventory usage, costs, payments and ledger signals; no automatic financial mutation |
| `lib/pal/worker-assistant.ts`, `lib/pal/worker-fleet.ts`, `lib/pal/local-fleet.ts` | Worker recommendations and fleet data |
| `workflows/robotics/delivery-controller.ts` | Existing path lengths, ETA estimates, phase transitions and Engine; collect measured simulator outcomes |
| `workflows/robotics/physics.worker.ts`, `mujoco-adapter.ts`, `simulation-protocol.ts` | Physics integration; deterministic benchmark harness and bounded telemetry |
| `public/hotel-world/room-routes.json`, XML assets | Existing geometry/routes; reuse in digital twin |
| `front-desk/FrontDesk.tsx`, `Pal.tsx`, `WorkerDashboard.tsx`, `InventoryOperations.tsx`, `DeliveryOperations.tsx`, `RobotViewport.tsx`, `RobotSimulation.tsx`, `LiveRobotViewport.tsx`, `GuestDeliveryTracker.tsx` | Add intelligence UI without breaking existing flows |
| `tooling/verify-*.mjs`, `*.test.ts` | Extend existing mocked provider and browser verification |

References: [README](https://github.com/24CS008Mishri/Mehmaan/blob/main/README.md), [PAL documentation](https://github.com/24CS008Mishri/Mehmaan/blob/main/docs/pal.md), [dependencies](https://github.com/24CS008Mishri/Mehmaan/blob/main/package.json), [guest recommendation source](https://github.com/24CS008Mishri/Mehmaan/blob/main/lib/pal/guest-recommendations.ts), [database](https://github.com/24CS008Mishri/Mehmaan/blob/main/lib/pal/database.ts), [conversation](https://github.com/24CS008Mishri/Mehmaan/blob/main/lib/pal/conversation.ts), [API](https://github.com/24CS008Mishri/Mehmaan/blob/main/app/api/pal/route.ts), [delivery controller](https://github.com/24CS008Mishri/Mehmaan/blob/main/workflows/robotics/delivery-controller.ts).

## 3. Central architecture — MEHMAAN CORE

The original idea was a website brain with sensory system (events), short/long-term memory, learning, reasoning, decisions, actions and feedback. Apply it specifically to the existing hotel. The brain is a shared intelligence engine, not a single neural network or a replacement for VAANI/MAYA. Divide its intelligence into **Guest Intelligence** (personalization, understanding, service) and **Hotel Operational Intelligence** (forecasting, inventory, staffing, fleet, revenue and risk). Specialized agents/modules cooperate with the same brain under scoped permissions.

```mermaid
flowchart TD
  G[VAANI / Guest] --> API[Existing PAL API and authorization]
  M[MAYA / Staff] --> API
  W[Worker assistant / Robot fleet] --> API
  API --> STATE[(Authoritative hotel state)]
  API --> OUT[Transactional event outbox]
  OUT --> EXP[(Structured experience database)]
  EXP --> MEM[Scoped memory engine]
  EXP --> TRAIN[Learning and evaluation worker]
  SIM[Virtual hotel and MuJoCo simulations] --> EXP
  TRAIN --> REG[Model registry and artifacts]
  REG --> INF[Predictive inference / decision engine]
  MEM --> INF
  INF --> API
  INF --> OBS[Redacted live activity / explanations]
  TRAIN --> OBS
  OUT --> OBS
  OBS --> UI[Three.js Neural Command Centre]
```

Logical learning loop: **Observe → Remember → Learn → Decide → Act → Evaluate → Observe**. Business actions continue to use deterministic validations and explicit confirmations. Store outcomes after commit, link predictions to outcomes, and avoid turning the synchronous guest API into a long-running training worker.

Three types of learning: (1) immediate validated memory retrieval/update, (2) actual incremental/batch ML parameter updates with versioning, (3) decision optimization using observed reward or measured comparison. LLM reasoning and RAG can support these, but are not themselves proof of weight training. Begin with simple baselines, then use advanced methods when data and evidence justify them.

## 4. All seven approved intelligence features

### 4.1 Self-learning VAANI

Learn consented guest preferences from prior orders and explicit feedback: item choices, morning/evening patterns, budget, preferred language, accepted/rejected suggestions, service preferences. Example: guest repeatedly orders coffee around 8 AM; next morning suggest coffee, but never order without confirmation. Use time, recent choices, item features and availability; rank eligible items with a learned model. Retain existing budget, stock, food facts, dietary exclusions and safety rules; never infer allergy safety from a learned preference. Provide preference correction/deletion and stay-scoped memory by default, persistent returning guest identity only with consent and verified linking. Cold start uses catalog popularity/rules; explore only among safe eligible choices. Surface retrieved evidence to the user where appropriate.

### 4.2 Predictive MAYA

Phase 4 adds transactional room readiness and housekeeping, staff inventory and workload evidence, and an explicit development shadow comparison. [Phase 4 implementation and evidence](docs/brain/PHASE_04_PREDICTIVE_MAYA.md)

Move from request-driven operations to proactive decision support: demand by SKU/time, projected stock depletion, recommended restock with safety stock, peak workload, anomalous wastage, delayed orders, recurring issues. Example UI: 35 water bottles remaining, predicted demand 52, recommend 25 additional units (including 8 safety stock). Another example: evening demand peaks 7–9 PM. Forecast uncertainty and data sufficiency must be visible. Never silently purchase inventory or change prices. Expand optionally to occupancy forecasting (7/15/30 days), staffing recommendations, maintenance history, dynamic pricing and room allocation only if appropriate data and existing modules support them. For pricing, a historical association is not proof of causality; require manager approval and constraints. These extensions came from the initial general hotel-brain brainstorm, not verified existing features.

### 4.3 Intelligent robot fleet

Learn actual measured simulation travel times, queue delays, route effects, interrupted missions, utilization and robot eligibility. Predict ETA and recommend assignment/dispatch order. Keep physical/simulator execution separate from ML. Respect availability, route validity, payload/room ownership, collection/load confirmations, recovery and collision/safety rules. Example candidate display: robot 1 ETA 45 s, score 92; robot 2 ETA 95 s, score 56; robot 3 ETA 130 s, score 31 (illustrative, do not hardcode). Baselines: FIFO, existing path estimate, earliest eligible robot, shortest predicted completion time. Advanced contextual bandit or RL only after benchmark and simulation safety tests. No unsafe exploration on real guests.

### 4.4 Learn from mistakes

Capture original utterance or redacted features, initial intent/slots, correction, validated final intent and actual outcome. Example: 'Bring two bottles of water' initially parsed as one; guest corrects to two; record only after confirming correction. Use existing repair/confirmation flow to prevent incorrect order. Immediately retrieve a verified correction example when context matches; separately train a candidate intent/slot model and evaluate on unseen variants. Gujarati/Hindi/Hinglish/English and other existing supported locales need diverse examples. Do not manufacture errors in the real guest flow just for a demo; use an isolated teaching scenario or genuine failure. Do not equate a changed order ('actually make it three') with a transcription error unless evidence supports that label. Filter poisoning, contradictory feedback, PII and low-confidence labels. Do not update Sarvam/Groq provider weights: learning occurs in our own classifier, retrieval and correction system.

### 4.5 Hotel digital twin

Extend existing MuJoCo virtual corridor/robot into a virtual hotel operations simulator. Model guest arrivals, occupancy, time-of-day demand, worker availability, inventory, orders, preparation/collection times, route missions, failures and recovery. Use seeded, repeatable scenarios: 20 simultaneous orders, two unavailable workers, demand doubling, robot failure, weekend/festival peak, shortage, mixed stress. Compare policies with identical workload, routes and seeds; distinguish discrete-event operational simulation from measured MuJoCo physics. UI can render both worlds using existing Three.js assets. Do not require a browser tab to run thousands of training missions if a reliable headless/accelerated harness can be implemented; otherwise document limits and use a separate worker/harness with measured physics calibration. Simulated results are labeled as such and never mutate live hotel state.

### 4.6 Shared agent memory

| Memory type | Purpose |
|---|---|
| Short-term | Current conversation, pending confirmation and temporary context |
| Episodic | Past experiences, action receipts and outcomes |
| Semantic | Verified hotel facts, guide, menus and policies |
| Guest | Consented preferences, scoped to verified identity/stay |
| Operational | Stock, orders, workload, fleet patterns |
| Procedural | Verified procedures, correction examples, successful handling methods |

Use PostgreSQL structured facts and optional pgvector semantic retrieval with local sentence embeddings; do not vectorize all records indiscriminately. Each memory has source/evidence, provenance, scope, time, confidence, expiry and version; permit review, correction and deletion. The worker should only access relevant operations; guests must never see other guests' records. Use hotel policies as authoritative data, not inferred memories.

### 4.7 Brain monitoring dashboard

Create **MEHMAAN CORE — Neural Command Centre / Intelligence Centre**, a staff-authorized page integrated into the current site. The visual centerpiece is an actual interactive Three.js brain representing real subsystems and activity. Include live event stream, training lab, model evolution, memory graph, XAI, digital twin, what-if simulator, teach mode and governance. All detailed UI requirements are specified in sections 10–14. Judges can personally interact with and verify the learning. The dashboard is not an optional decorative final touch; develop alongside the actual training and backend integrations.

## 5. Technology and deployment choices

Retain Next.js/React/TypeScript and existing DB/voice/robot stack. Proposed additional service: Python + FastAPI, separate training worker, River for incremental learning, scikit-learn for classifiers/regression, optional XGBoost for tabular models, sentence-transformers and pgvector for semantic memory, SHAP for suitable model explanations, optional MLflow for registry, optional Redis for queues/cache if needed, PyTorch/Gymnasium only for justified advanced models/RL. LangGraph was suggested for agent orchestration in the early brainstorm; do not require it if existing PAL orchestration is adequate. RAG or existing LLM may provide bounded reasoning but should not own transactional state. Three.js is mandatory for 3D; React Three Fiber optional wrapper, React Flow for 2D graph, GSAP/Motion for animation, Recharts for charts, SSE/WebSocket for live updates. Verify current dependency compatibility; prefer minimal additions and reuse existing UI.

Local: Docker Compose with existing Next server, brain API, worker and persistent model volume; existing SQLite demo remains usable with documented adapter or fallback. Hosted: Next/Vercel, PostgreSQL, persistent Python service (e.g. Railway/Render/dedicated server), background training worker, object storage (e.g. Supabase Storage/S3). Do not run long model training inside Vercel request handlers. Service-to-service authentication, request timeouts, health checks, retries, no raw secrets in UI, graceful deterministic fallback if brain unavailable. No need to purchase an additional LLM API for initial ML training. Hosting vendors are options, not confirmed subscriptions or price promises.

## 6. Data design and model storage

There are three distinct storage categories: experience data (structured database), trained model artifacts (persistent disk/object storage), knowledge memory (structured DB + optional vectors). Inference loads the approved artifact into Python RAM; do not rely on RAM or ephemeral deployment filesystem as durable storage.

### Proposed logical schema (adapt to current migrations; no destructive replacement)

| Table | Essential fields / purpose |
|---|---|
| `brain_events` | event_id UUID, hotel_scope/demo_scope, stay/actor pseudonymous refs, event_type, occurred_at, correlation_id, causation_id, source (`real`, `synthetic`, `simulation`, `test`), schema_version, redacted payload, idempotency_key |
| `brain_outbox` | event_id, committed_at, attempt_count, lease, status, next_retry_at, delivered_at; transactional with business write |
| `brain_experiences` | experience_id, source_event_ids, task/model_type, feature schema version, features, label/outcome, label provenance, validation status, observed_at, dataset/simulation run ID |
| `brain_memories` | memory_id, scope/subject, type, fact or redacted content, evidence IDs, consent basis, confidence, created/updated/expires, review state, optional embedding |
| `brain_predictions` | prediction_id, model/version, request context snapshot, eligible options, output, uncertainty, baseline output, latency, created_at, correlated outcome ID |
| `brain_feedback` | feedback_id, prediction/turn/event ID, correction/accept/reject/outcome, validation provenance, time, scope |
| `brain_datasets` | dataset_id, version/hash, feature/label schema, source counts, seed/generator version, split definition, lineage, created_at |
| `brain_training_runs` | run_id, dataset_id, model family, hyperparameters, seed, status, stage, completed units/total when known, timings, logs, failure reason, candidate version |
| `brain_models` | model_id/version, task, artifact URI/hash, serializer/dependency versions, dataset/run IDs, metrics, status (candidate/approved/active/rejected/retired), previous version |
| `brain_evaluations` | evaluation_id, model/baseline version, dataset/split, metric definitions, scores, sample counts, slice metrics, uncertainty, pass/fail checks |
| `brain_simulation_runs` | run_id, seed, configuration, engine version, baseline/policy IDs, status, results, source, timestamps |
| `brain_mission_metrics` | mission ID, scenario/route, distance, robot, queue, start/arrival/collection/return times, interruption, completion, source |
| `brain_governance_audit` | actor, action, model version, reason, time, old/new state; append-only audit |

Indexes: scope + time, event type + time, correlation ID, unique idempotency key scoped per tenant/demo, model + version, job status/lease, source + split. Use transactional commits and at-least-once delivery with deduplication; avoid logging duplicate outcomes after retries. Retain no full raw audio or transcript by default; use minimized/redacted training examples, consent controls and retention. Protect identifiers and billing details. Implement migrations and test both supported DB modes; consider portability of JSON/vector features.

### Artifact storage

Local example: `brain/artifacts/recommendation/v1.joblib`, `v2.joblib`, `v3.joblib`; equivalent folders for demand, robot ETA, intent, anomaly and dispatch. Production immutable keys e.g. `models/{task}/{version}/{sha256}/model.joblib`. Use model-specific compatible serialization (River state, scikit-learn joblib, PyTorch state dict if needed); never load untrusted pickle/joblib artifacts. Store checksum, dataset version, feature schema, dependency lock, metrics and approval in registry. Atomically activate an approved version, retain previous artifact for rollback, verify loading on service restart and across deployments. Keep artifacts and sensitive datasets out of Git. Version model code separately from binary artifacts.

## 7. Initial learning — generate experiences, not thousands of hand-written test cases

User's question: should we create thousands of inputs and expected outputs? Yes, for supervised tasks, but automate generation and keep evaluation separate. Build a **Synthetic Experience Generator** and a **Virtual Hotel Simulator**; synthetic labels must be validated. Use existing deterministic rules as baselines, not unquestioned ground truth. Prefer actual simulator measurements for ETA. Start with modest reproducible datasets and scale based on coverage and benchmark results, not arbitrary numbers.

Four stages: synthetic training → simulation training → real-world learning → continuous improvement. Store source provenance and never describe synthetic or simulated experiences as actual guests. Do not mix real evaluation with generated evaluation without labels.

### 7.1 Generator design

Seeded configurable room count, number of days, occupancy, orders per occupied room, guest personas, time-of-day, weekdays/weekends/festival scenarios, budget/preference profiles, inventory consumption, staff availability, stockouts, complaint classes, language variants, cancellation/amendments, robot interruption and collection delays. Include ambiguity, negation, code-switching, typos, quantity changes, item substitutions, out-of-stock, allergy/emergency and adversarial cases. Use templated/controlled generation plus optional reviewed LLM paraphrases; check exact slots and labels. Generate distinct sentence-template families, guest cohorts and time spans for testing. Produce manifest with seed, configuration, generator version, schema, counts, labels and validation failures.

Prototype dataset sizing formula: `round(rooms * days * occupancy / 100 * orders_per_occupied_room)`. Default 50 rooms × 365 days × 70% × 3 = 38,325 orders (estimate, not measured). UI sliders: rooms 10–200 step 10; days 30–730 step 5; occupancy 20–100 step 5; daily orders 1–10. Show estimated orders, occupied room-nights and average daily orders. The estimate must be separate from actual generated counts.

### 7.2 Specialized models and tasks

| Model | Inputs and labels | Initial algorithm / baseline | Metrics |
|---|---|---|---|
| VAANI/MAYA intent and slots | redacted utterance, locale, authorized context → intent/item/quantity/room reference; confirmed correction labels | rules/Groq baseline; character n-grams or pretrained embeddings + classifier, slot rules/model, River candidate | macro F1, slot exact match, joint accuracy, abstention, locale slices |
| Guest recommendation | time, item/category, safe preferences, recent choices, eligible set → accepted/rejected/ordered | popularity/catalog rank baseline, logistic classifier/ranker; contextual bandit later | acceptance with denominator, ranking precision/NDCG, coverage, rejection, safety constraints |
| MAYA demand | day, time, occupancy, prior demand, season, trend, stockout → future units consumed/requested | seasonal naive/moving average, regression/gradient boosting or online regression | MAE, WAPE with zero handling, forecast bias, interval coverage |
| Robot ETA | distance, route, queue, availability, robot state → measured arrival/mission seconds | existing estimate, regression | MAE seconds, p95 absolute error, completion/failure slices |
| Dispatch | eligible robots, orders, queue/route/context → policy choice and measured reward | FIFO, earliest eligible, shortest predicted completion; bandit/RL later | mean/p95 wait, throughput, utilization, completed missions, fairness, interruptions |
| Anomaly/complaint | inventory/ledger/event features, labeled operational issues | rules/statistical thresholds, isolation forest or classification | precision/recall/F1 where labels exist, false alerts, detection latency |

Additional optional models: occupancy forecast, staffing, maintenance, pricing, cancellation and room recommendation only if relevant data/workflow exists. Keep recommendation and operational model training independent, not one monolithic model.

### 7.3 Example training rows (illustrative)

Intent: `Bring two water bottles` → PLACE_ORDER, water, 2; `Mare be pani ni bottle joie che` → same; `Mujhe do pani ki bottle chahiye` → same; `My AC is not working` → maintenance request, AC; `How much is my room bill?` → CHECK_BILL; `Actually, make it three` → quantity update with pending-order context; `Where is my food?` → TRACK_DELIVERY. Map to actual PAL contracts; these are conceptual labels, not necessarily current action enums.

Recommendation: 8 AM, coffee preference, coffee offered, accepted; same context cold drink rejected; 1 PM vegetarian preference, veg thali accepted; 8 PM snacks, sandwich accepted; 11 PM water preference, coffee rejected. Real label comes from observed choice, not fabricated acceptance. Track exposures to avoid interpreting absence of purchase as rejection.

Demand chart example Mon–Sun units: 32, 28, 34, 37, 49, 78, 69. Robot example rows distance/queue/condition/time: 20m/1/normal/35s, 45m/3/normal/82s, 30m/5/normal/110s, 50m/2/interrupted/160s. These values illustrate schema; actual ETA labels come from instrumented simulator. Distinguish requested demand from observed sales when out of stock.

### 7.4 Initial scale targets (not mandatory acceptance thresholds)

| Task | Earlier proposed target |
|---|---:|
| Multilingual intent | 20,000 examples |
| Recommendations | 50,000 interactions |
| Demand | 365–730 virtual days per scenario |
| Robot ETA | 10,000 measured simulation missions |
| Dispatch | 50,000 decisions |
| Anomaly | 10,000 events |
| Conversation correction evaluation | 5,000 examples |

Use small smoke datasets first; increase only if meaningful. A 50,000-case illustrative split was 70% training (35,000), 15% validation (7,500), 15% testing (7,500). Time-series split chronologically; intent split by template family; recommendation split by guest/time; robot split by scenario/route/seed where feasible. Hold out untouched benchmark data and keep synthetic vs real metrics separate. Never train on test or repeatedly tune to final test. Report sample size and confidence/limitations; high synthetic F1 does not establish real hotel performance.

## 8. Continuous learning and evaluation

1. Capture validated actions and outcomes from actual hotel workflows; log decision context when prediction was made, not reconstructed from future information.
2. Join feedback with the prediction/turn ID, validate labels, exclude sensitive or untrusted records, and deduplicate.
3. Immediate scoped memory update when justified; model learning uses River incremental update or scheduled mini-batch/full retraining in a separate worker. Use replay/representative data and monitor drift/forgetting.
4. Candidate V2 uses new data but active V1 remains unchanged. Evaluate candidate and baseline on held-out sets; compare safety/permission/dietary invariants, regression slices, accuracy/error, latency and reliability.
5. Promote only after configured evidence threshold and approval policy. Reject inferior candidates and record why. Atomic rollback to previous approved version; model failures cannot break existing business flows.
6. Track real production outcomes and drift, with minimum samples and configurable thresholds. Keep the model registry and training progress live in UI. Training can be paused; disabling learning does not erase existing memory or stop essential hotel operations.

No promise that every version improves. Show regressions and rejected candidates. Use actual model weights/parameters changing and persisted versions as evidence of training. Cold-start fallback remains available. For live learning, separate guest corrections that change memory from genuine model parameter updates; dashboard must label these separately. Optional controlled bandit exploration among safe, approved options with logging of choice probability; never explore dangerous or financial actions. For dispatch RL in simulation, state = queue, eligible robots, route/time features; action = eligible assignment or scheduling choice; reward balances wait, success, fairness, resource use and interruption penalties. Toy example robot A 40s/+10, B 90s/+3, C 150s/−5 is a teaching illustration, not a production reward definition. Benchmark against traditional algorithms before promotion.

## 9. Proposed service structure and contracts

```text
Mehmaan/
  app/                         # existing routes; add staff intelligence page/API
  front-desk/                  # existing UI, add core components
  lib/
    pal/                       # preserve existing authoritative flows
    intelligence/
      event-collector.ts
      memory-client.ts
      brain-client.ts
      feedback.ts
      decision-policy.ts
      contracts.ts
  workflows/robotics/          # existing; telemetry and benchmark hooks
  brain/
    main.py                    # FastAPI
    memory/
    learning/
    models/                    # model source, not committed artifacts
      recommendation.py
      demand.py
      delivery_eta.py
      intent.py
      anomaly.py
      dispatch.py
    simulation/
    evaluation/
    training/
    artifacts/                 # ignored; local persistent mount
    tests/
    requirements.txt           # or pinned pyproject/lock
```

Proposed API surface (names illustrative; adapt to repo): `POST /events` (idempotent batch ingest), `POST /predict/{task}`, `POST /feedback`, `GET /memory` and validated scoped mutation endpoints, `POST /training/runs`, `GET /training/runs/{id}`, `POST /training/runs/{id}/cancel`, `GET /models`, `GET /models/{id}/evaluations`, `POST /models/{id}/approve|activate|rollback`, `POST /simulation/runs`, `GET /simulation/runs/{id}`, `GET /intelligence/summary`, `GET /intelligence/activity` (SSE), `GET /health`. Route browser requests through authenticated Next server; do not expose internal worker keys. Validate input/output schemas, role/tenant, request IDs, pagination, rate limits, timeout and error states. Long jobs return a durable job ID; report queued/running/evaluating/succeeded/failed/canceled states. Show progress from actual completed units only; indeterminate if unknown. No fake timers. Retry/lease recovery and idempotent job submission. For SSE use event IDs and replay/reconnect cursor, bounded buffers and redacted role-scoped messages; polling fallback if hosting limits streaming. Model inference and training share versioned feature contracts.

## 10. Neural Command Centre — UI direction and complete navigation

Design a premium futuristic dark command centre (near-black navy `#080c17`, panel `#151b2b`, electric violet `#a78bfa`, cyan `#22d3ee`, green `#34d399`, amber `#fbbf24`, pink `#f472b6`, blue `#38bdf8`). This is the earlier prototype palette, not a mandate to recolor every existing guest page. Make a cohesive dashboard with responsive panels, crisp typography, restrained glow, meaningful motion, a live status bar and real data. Aim for a JARVIS-like experience without sacrificing legibility, performance or usefulness. Three.js is the primary 3D technology, not a pre-rendered image. Use existing Three.js version and renderer patterns; add libraries only when justified. The visual is a conceptual system topology, not an anatomical brain or a literal map of ML neurons/weights. Show what each node actually represents.

### Six main tabs

| Tab | Scope |
|---|---|
| Neural Overview | Live interactive 3D brain, event stream, health, key metrics, selected subsystem inspector |
| Training Laboratory | Data generation, virtual training runs, training controls, teach mode, evaluation results |
| Memory Explorer | Interactive graph of authorized memories, evidence and corrections |
| Brain Evolution | Model registry, baseline comparison, performance trends, errors, version timeline |
| Digital Twin | Existing hotel robotics, scenario simulation, baseline vs optimized comparison, what-if |
| AI Governance | Approvals, permission boundaries, learning pause, rollback, audit and data controls |

Include global CORE activity indicator in existing navigation (brain icon with truthful status: ready, collecting, training, degraded, offline, paused). Clicking opens authorized Neural Command Centre. Maintain guest/staff/worker boundaries. Do not display guest identities or raw sensitive logs on a projector or cross-stay screen. Provide demo mode with isolated synthetic data, clearly labeled. Preserve accessibility: keyboard selection, text alternative to 3D, reduced-motion toggle, high contrast, focus/hover, responsive layout, no critical info conveyed only by color. Provide loading/empty/error/offline states, source badges and last updated timestamps. Hide unsupported predictions rather than inventing numbers.

## 11. Live 3D brain and activity visualization — detailed spec

### 11.1 Three.js centerpiece

Original concept: central glowing CORE hub surrounded by six colored subsystem nodes: VAANI (top, cyan), Memory (upper right, violet), Learning (lower right, green), Robotics (bottom, blue), Prediction (lower left, amber), MAYA (upper left, pink). A stylized neural sphere with interconnected points, rings and edges; optional additional Reasoning, Decision, Feedback, worker nodes when actual telemetry exists. Use a 3D scene with perspective camera, orbital controls, zoom/pan, selection by raycaster, responsive labels, hover glow, camera focus/reset, pause/reduced motion, legend. Build nodes/edges from a typed topology config, use stable IDs, lightweight geometry and instancing for particles. Background subtle grid/starfield if desired, but never interpret idle animation as actual inference. Nodes idle/dim when inactive; light only on real validated event, with distinct status for failure/queued/training. A selected node reveals description, health, event count, latest event, active model/version, current job and related evidence with drill-down. Keyboard-accessible list mirrors 3D selection. Render data flow as animated particles along edges in causal order using correlation IDs, not randomized pulses. Show concurrent flows without overwhelming; cap active particles and expire on a bounded timeline. Handle reconnect/replay without re-counting events; clean resources on unmount (RAF, controls, renderer, textures, geometries, listeners); throttle background rendering; WebGL fallback to accessible 2D graph.

Example original 2D layout used nodes at coordinates VAANI (180,42), Memory (300,105), Learning (300,235), Robotics (180,295), Prediction (60,235), MAYA (60,105), CORE (180,170) in 360×340 canvas. This is a reference for topology, not a requirement to flatten the 3D scene. Click any of six subsystem buttons or the corresponding node to show its details. In the actual site the visual responds to backend telemetry, not the chat prototype's manual selection alone.

### 11.2 Actual event → animation mapping

| Event / stage | UI behavior |
|---|---|
| `turn.received` | Pulse VAANI/MAYA/worker node according to authenticated source; open correlation trace |
| `memory.retrieved` | Pulse edge agent→Memory→CORE, show number of allowed memory records and redacted references |
| `intent.predicted` | Pulse reasoning/inference stage; show intent/slots, model version/confidence if meaningful |
| `decision.proposed` | Pulse decision node; show safe alternatives and constraint status |
| `action.confirmation_requested` | Awaiting confirmation state; no action-success animation |
| `action.committed` | Pulse operation node and receipt, only after DB commit |
| `mission.assigned`, `mission.arrived`, `mission.collected`, `mission.completed`, `mission.interrupted` | Robotics edge/node and actual phase transition/metrics |
| `feedback.validated`, `memory.updated` | Memory/feedback node; label immediate memory learning |
| `experience.recorded` | Learning node, count new validated experience (not training completion) |
| `training.started/progress/completed/failed` | Learning node with real job status/stage/count |
| `evaluation.completed`, `model.promoted/rejected/rolled_back` | Model registry/Brain Evolution update; success/failure based on actual result |
| `forecast.created`, `anomaly.detected` | Prediction/MAYA node, show real forecast/alert and source |

Event names are a proposed canonical taxonomy; implement consistent schemas rather than inventing frontend events. Include event ID, sequence/cursor, type, source, subsystem, timestamp, correlation ID, safe summary, status, scoped references. Graph animation is a visual abstraction of logged system stages, not hidden chain-of-thought or actual neural activations. Show structured reasoning summaries, retrieved evidence, validation results, model inputs/outputs and uncertainty. No private model reasoning transcript.

### 11.3 Live Neural Activity panel

Chronological feed beside 3D scene, filter by subsystem/source/status/correlation ID, auto-follow toggle, pause/resume display, expandable event details, model links, relative and absolute time. Example original feed (illustrative):

| Time | Subsystem | Summary |
|---|---|---|
| 22:41:01 | VAANI | Guest requested two water bottles |
| 22:41:02 | MEMORY | Retrieved permitted prior preferences |
| 22:41:03 | REASONING | Identified order intent and quantity |
| 22:41:04 | DECISION | Stock validated; confirmation requested |
| 22:41:12 | ROBOTICS | Recommended eligible robot with lowest predicted ETA |
| 22:42:02 | FEEDBACK | Guest confirmed collection |
| 22:42:03 | LEARNING | New labeled delivery experience collected |

In production each row is generated by the actual event, not by a scripted delay. If the flow is only recommending a robot, do not imply assignment was made. Trace the full journey with model version and correlated outcome, with redaction.

### 11.4 Overview metrics and cards

Real counts: experiences by source and validation status, unique memories, active models, training runs, validated patterns (define validation threshold), acceptance rate with sample count, forecasts/alerts, current brain health and latency. Show a source composition bar/donut for real/synthetic/simulation and separate test data. Original example mock: total experiences 184,529, real 12,841, knowledge memories 3,248, model updates 47; source composition synthetic 60%, simulation 33%, real 7%. Earlier simpler mock: 12,482 experiences, 38 patterns, 89% acceptance, 4 active models. These are strictly illustrative, not targets or default counters. Do not reuse them when backend has no data. Define counts so real/synthetic/simulation sum correctly and make denominators explicit.

Recent discoveries example list: evening demand rises on weekends; robot 2 takes longer on corridor routes; afternoon water demand increases; returning guests accept prior meal choices. Only display if measured evidence supports the pattern; show source, sample size, time window, confidence and link to data. Distinguish hypotheses from validated discoveries. A model can identify new patterns and suggest experiments in sandbox; it cannot autonomously change production policies.

## 12. Training Laboratory, Teach the Brain and Brain Evolution

### 12.1 Judge-interactive teaching workflow

Provide a sandbox mode that uses the actual inference and correction pipeline. Judge supplies typed or spoken instruction (not only canned examples), observes initial interpretation, confirms or corrects intent/item/quantity, sees validation and stored experience, then retries the same or related instruction. Original example: `Mare be mineral water joie che` → initial quantity 1 → correction to 2 → validated training example → memory updated → repeat instruction, expected quantity 2. UI shows original and corrected slots, provenance, confidence, memory ID, example ID and whether model training was triggered. If initial prediction is already correct, show success and allow a novel variation; do not force a wrong prediction to stage a win. Original prototype buttons: Correct VAANI → Update brain memory → Test VAANI again → Restart demonstration. Actual controls must reflect genuine user correction and real state; no canned state progression falsely presented as ML. Clearly distinguish immediate correction retrieval vs model weight update. Optionally launch an actual small training run and evaluate on an independent mini benchmark, then inspect changed version and promotion status. Judges can see rejection or failure, not guaranteed improvement. No live guest order or payment generated by teaching sandbox.

### 12.2 Virtual Hotel Training Lab

Controls: room count (25/50/100/200), duration (7/30/90/365 days), occupancy and orders per room, seed, language mix, guest profiles, inventory/robot/staff conditions. Scenario radio options: normal hotel operations; festival/peak demand; inventory shortage; robot failure/congestion; mixed challenges. Original UI default 50 rooms, 30 days, normal; prototype preview estimated `round(rooms * days * .75 * 3 * (festival ? 1.4 : 1))` = 3,375 orders, approximate delivery events 80% and potential feedback events 15%. These preview assumptions are not actual generated data. Provide preview estimate, then explicit Generate Dataset / Run Simulation / Train Models controls invoking real jobs, progress, cancellation, logs, actual completed records and validation failures. Allow select model(s), dataset version, compare baseline and download anonymized sample/manifest if permitted. Display virtual duration vs wall time, number of actual scenarios and missions, dataset lineage and source. Do not claim every generated delivery is a MuJoCo run; display physics vs discrete-event counts. Do not automatically promote candidate or mutate actual hotel state from this page.

### 12.3 Brain Evolution and model registry

Charts: model version performance over time, baseline vs learned model, sample counts, prediction error distributions, confusion matrix/locale slices, demand actual vs forecast with uncertainty, ETA predicted vs actual, acceptance rate, latency and failed cases. Click version point → run detail, feature schema, dataset manifest, evaluation split, baseline, metric definition and status. Controls for filters (task, source, time, model version), compare versions, approve candidate, rollback, inspect failures. Make metrics task-appropriate rather than treating everything as a generic accuracy score. If there is not enough real data, explicitly show synthetic evaluation or insufficient samples.

Original illustrative charts (retain visual concepts, not fabricated production values):

- Weekly interpretation accuracy W1–W6 = 62, 71, 74, 82, 86, 92%; earlier dashboard line chart.
- VAANI model evolution V1–V6 = 64, 72, 77, 85, 90, 94%; baseline fixed at 64%; show two series on same benchmark.
- Before/after bars: intent 72→94%, recommendation acceptance 48→83%, complaint classification 68→91%, demand prediction score 56→86% (replace ambiguous score with WAPE/MAE), ETA error 18.4→4.2 seconds (lower better).
- Example model registry: VAANI intent v8 94.2% F1; recommendation v12 89.1% acceptance; MAYA demand v6 8.4% WAPE; robot ETA v9 4.2 s MAE; anomaly v4 91.2% F1. Never claim these values without evaluation.
- Training split visualization: 70/15/15 stacked bar, 35k/7.5k/7.5k on a 50k example dataset; actual manifest determines numbers.
- Demand chart Mon–Sun 32/28/34/37/49/78/69 units, as described in section 7.

Visually communicate lower-is-better metrics correctly; do not present a monotonic line as proof unless comparable evaluation supports it. Include real outcome metrics separately from held-out test metrics. A model promotion timeline should include rejected candidates, rollback and training data source. Show downloadable evaluation evidence if authorized.

## 13. Memory Explorer, explainable AI, and site-wide integration

### 13.1 Visual memory graph

Three.js interactive knowledge graph (or accessible React Flow companion view). Central anonymized guest profile node linked to Morning, Coffee, Gujarati, Veg meals, Room service, Past orders; color by type; click node to inspect source, timestamp, supporting events, confidence, consent, scope and expiry. Original example: Profile 024 → coffee preference, evidence seven morning orders; source consented order history. Use real evidence or isolated demo seed with source label. Search/filter by memory type, agent, time, source; expand/collapse related nodes, highlight path retrieved by current agent request, show updates/corrections and deletion. Separate hotel knowledge graph from guest graph and restrict cross-stay access. Avoid displaying raw PII in demos. No synthetic memory masquerading as live customer history. Provide readable list/table alternative to 3D.

### 13.2 Explainable decisions

Add **Why did AI decide this?** affordance to MAYA forecasts, VAANI suggestions and robot selection. Show input facts, eligibility constraints, current model/version, forecast/score, uncertainty, baseline, evidence and actual contributions where algorithm supports them (e.g. SHAP for appropriate model). Distinguish local contribution from global feature importance; do not invent normalized percentages or LLM-generated rationale masquerading as measured explanation. Display a simple arithmetic business rule when relevant.

Original illustrative restock card: current stock 35, predicted demand 70, safety stock 10 → recommend 45 additional bottles. Sample bars historical consumption 40%, occupancy 30%, weekend 20%, recent trends 10% were illustrative; replace with genuine explanations, units and direction. For rule-only fallback show deterministic formula and inputs. For recommended robot, show actual eligibility, predicted completion, wait and reason why other candidates are excluded. For recommendation, show authorized evidence (time preference, recent selections) and stock/dietary checks. If confidence is low, say so and recommend human review.

### 13.3 Integration across current pages

| Existing area | New UI behavior |
|---|---|
| VAANI guest front desk | Scoped memory accessed/learned indicator, personalized eligible suggestions, correction and confirmation, no sensitive backend logs |
| MAYA staff assistant | Predictive alerts, evidence-backed recommendations, accept/reject feedback, action receipts |
| Inventory | Stock depletion forecast, demand chart, safety-stock suggestion, uncertainty, explainability |
| Robot fleet / guest delivery | ETA with source, recommended eligible robot for staff, actual delivery progress for guest |
| Guest profile | Consented preferences, evidence and correction/delete controls |
| Staff dashboard | Core activity/status, alerts and direct link to Neural Command Centre |
| Accounting | Anomaly alerts for authorized staff, never silently change ledger |
| Worker dashboard | Relevant queue/dispatch suggestions and evidence, no unrestricted guest memory |
| Navigation | CORE heartbeat based on real health/job/event status; open dashboard only if permitted |

## 14. Digital Twin and What-If Simulator UI

### 14.1 Side-by-side 3D hotel comparison

Render identical hotel layouts using the existing MuJoCo/Three.js corridor assets. Left: traditional FIFO/baseline scheduling; right: MEHMAAN CORE learned/optimized dispatch. Same input workload, routes, seeds, robot count, staff/collection assumptions. Controls: play/pause, speed, reset, choose seed, stress scenario, timeline scrub/replay if supported, select robot/order, inspect paths and queue. Actual trajectory from simulation, not fictional movements. Compare average and p95 delivery/wait times, completed/pending orders, utilization, interruptions, throughput, fairness, safety/route violations. Original concept example left 124 s mean/12 pending, right 76 s/4 pending — strictly illustrative. Keep benchmark result if baseline wins; show why and tradeoffs. Avoid unfair comparison due to different workloads, time windows or physics. Headless/discrete-event simulations can be replayed in 3D with explicit labeling; if a real-time physics mode is shown, use actual physics telemetry. Never label replay as live hotel activity.

### 14.2 What-if operational sandbox

Controls originally: occupancy slider 10–100% step 5, available robots 1–6, orders/hour 5–100 step 5; defaults 85%/3 robots/40 orders per hour. Add stock, staff count, robot failure, festival multiplier, seed and time horizon where supported. Example prototype utilization formula `orders_per_hour / (robots * 15) * 100`; with defaults ~89%, assumed capacity 15 deliveries/robot/hour. If demand exceeds capacity, toy suggestion `ceil(demand/15) - robots` extra robots or redirect to staff; high occupancy (>=85%) flags inventory/staff review. In actual system, label simple capacity estimate as baseline; use measured cycle time or calibrated model for actual prediction, occupancy must meaningfully affect workload when used, avoid impossible precision. Run simulation against a snapshot in isolated namespace, show forecasts/uncertainty, queue buildup, shortage risk, recommended mitigation and before/after effects. Allow judge to disable one robot, increase demand, reduce stock or workers and observe actual consequence. No real inventory/ledger/robot writes from sandbox.

### 14.3 Optional reinforcement-learning teaching panel

Original interactive toy allowed choosing A/B/C with 40/90/150 sec and +10/+3/−5 reward, displaying fast/slow/penalty explanation. If retained, label as educational example, or connect to actual sandbox reward function and policy comparison. Do not display a toy reward as trained policy performance. RL is a later stage, not a prerequisite for intelligent scheduling; prioritize measurable baseline comparison and deterministic constraints.

## 15. Governance, security, safety and operational requirements

- Maintain existing PAL authentication, stay scoping, confirmations, idempotent turn receipts, access roles and reducer. Model output is untrusted input; validate schema and allowed actions. No direct database mutation from LLM/ML.
- Emergency, allergy/dietary, stock, payment and accounting rules override any recommendation. Do not make medical/safety claims based on learned preferences. Do not place orders, approve cash, change prices, issue refunds or modify bookings/ledger without required existing authorization.
- Separate real hotel, demo and training scopes. No tenant cross-contamination, no live state side effects in simulations, no raw PII/audio by default. Consent and retention/deletion, redacted dashboards, least privilege, server-only keys, secure transport. Address model/data poisoning, rate limits and abusive feedback; audit provenance.
- Train from validated labels; use model uncertainty/abstention and deterministic fallback. Do not present LLM reasoning as a private thought feed. No unauthorized self-modification of code, permissions or production policies.
- Governance tab: current active/candidate versions, evaluation reports, approve/reject/activate/rollback controls with confirmation and authorized actor audit; pause/resume learning, job cancellation, data provenance, delete/correct memory, model health, failure reasons. Maintain atomic version switch and rollback even after restart.
- Structured logging and metrics for inference latency, queue backlog, failures, drift, retries, training runtime and resource use. Graceful degradation if DB/brain/provider unavailable; existing guest order flow must continue where possible.
- Real-time UI with event stream replay, accessibility and reduced-motion, resource cleanup, bounded GPU memory and performance on ordinary laptops. Avoid collecting high-frequency raw physics frames unless necessary; sample/aggregate telemetry.

## 16. Implementation roadmap — actual training plus actual UI

Deliver each phase through existing workflows with tests and measured evidence. Phases 0–5 establish the infrastructure and operational baseline. Phase 6 prioritizes conversational task success and reliable voice.

| Phase | Backend milestone | UI milestone / evidence |
|---|---|---|
| 0 | Audit current branch, run existing tests, record baseline, agree migration/feature flags | Preserve existing screens and capture baseline behavior |
| 1 | Structured events, outbox, schema, API/worker, health, real event trace | Three.js Neural Overview shell and live event feed connected to real events |
| 2 | Seeded generator, manifests, split and first actual model training/registry | Training Lab controls, actual progress, dataset source/counts and first model version |
| 3 | VAANI memory, adaptive ranker and validated correction pipeline | Teach the Brain, memory explorer, guest indicators and real inference trace |
| 4 | MAYA demand/anomaly models, evaluation, alerts and safe recommendations | Forecast charts, XAI panel, inventory/MAYA integration |
| 5 | Candidate update/evaluation/promotion/rollback, model persistence | Brain Evolution, governance, real training progress and rejection reports |
| 6.0 | Audit current agents, language support, latency and execution boundaries | Isolated transcript and browser evidence |
| 6.1 | Advanced natural conversation and role-scoped context | Explicit references, clarification and reliable repair |
| 6.2 | Multilingual understanding and mixed-language turns | Separate text, speech, switching and synthesis evaluations |
| 6.3 | Bounded multi-intent plans, structured PAL tools and coordination | Authorized workflows, confirmation and per-step receipts |
| 6.4 | Real-time voice latency and interruption | Measured stage timings and reliable cancellation |
| 6.5 | Minimal integration with existing delivery dispatch and telemetry | Room 102 confirmation-to-delivery trace and human fallback |
| Future | Digital Twin, complete Neural Command Centre and final system verification | Scenario comparisons and displays grounded in measured behavior |

The earlier robot measurement, ETA and dispatch learning, what-if and optional reinforcement-learning concepts remain in the blueprint for future review. PAL confirmation and authorization, existing simulator and hotel geometry, the four specialized models, and evidence-backed CORE views continue to anchor implementation.

## 17. Acceptance criteria and verification checklist

A feature is not done because a UI exists. Require functional evidence and tests. At minimum:

1. Existing `npm run test:pal`, `npm run build`, `npm run verify:pal`, `node tooling/verify-worker-flow.mjs`, `npm run verify:talk`, `npm run lint`, `npm run typecheck` (plus relevant existing tests) pass or document pre-existing failures honestly. Check actual package scripts/current repo before running. No unrequested provider calls during mocked tests.
2. Committed order produces exactly one event and validated outcome despite retries; rejected/unconfirmed order does not become a success label. Outbox recovers after restart. DB mode compatibility verified, migrations non-destructive.
3. Seeded generator creates reproducible dataset/hash with source, validated labels and disjoint splits. Holdout leakage tests; genuine training run writes artifact and metrics. Restart reloads approved model. Model inference accepts versioned features and returns actual version.
4. VAANI recommends from safe eligible options, learns a validated preference, respects consent and scope, correction can be retrieved on later matching request; no forced learning success, no bypass of existing approval/dietary/emergency rules. Actual candidate training is demonstrable independently of memory lookup.
5. MAYA forecast calculated by real model with held-out metrics and appropriate uncertainty/fallback. Explainability matches real inputs/model or deterministic rule. No autonomous inventory/finance write.
6. ETA labels captured from actual instrumented simulator; benchmark against existing ETA. Dispatch only selects eligible routes/robots and handles failure/recovery. Baseline vs optimized scenario uses identical inputs; report metrics honestly even if no improvement.
7. Candidate evaluation gate blocks inferior/safety-failing model. Approve/reject audit, atomically activate and rollback, persistence after restart, graceful fallback on model corruption or brain outage.
8. Dashboard values derive from API/DB queries; no fake activity, hardcoded accuracy, decorative animation labeled as neural computation or fake progress. Empty state displays missing data. SSE replay/reconnect and filters work, correlated trace can be inspected. Actual real event lights the correct 3D subsystem and stops when idle.
9. Teach mode uses actual sandbox pipeline and isolation; generator/train buttons run real jobs and show actual progress; job failure/cancel visible. Memory graph evidence is queryable and scoped; dashboard XAI/graphs match evaluation records. Simulation comparison and what-if controls influence actual simulated outcomes without touching hotel state.
10. Three.js orbit, zoom, selection, inspect, reset, resize, keyboard/2D fallback, reduced motion and cleanup tested. Judge workflow works on target laptop/browser; measure frame rate and latency instead of claiming untested performance. No leaking guest data across roles/demos; authorization and redaction tests.
11. Provide reproducible local setup and deployment instructions, migration/rollback instructions, feature flags, test commands, actual generated dataset/evaluation manifest and model registry evidence. Clearly disclose unimplemented optional extensions, known limits, and external service configuration needs.

Suggested new tests: unit schemas/idempotency/feature transformations; integration event→experience→train→evaluate→artifact→predict; consent and stay boundaries; generator seed and split; model baseline comparisons; candidate rejection; rollback/reload; mocked/isolated provider; simulation seed reproducibility and recovery; E2E teach mode, training lab, live visualization, staff/guest role boundaries and offline fallback. Use independent fixtures and preserve production safety invariants. Never change test expectations just to make a learned model appear better.

## 18. Judge and jury demonstration script

Make judges participants rather than merely viewers. Use isolated demo data and actual backend. Suggested ~4-minute structure from original conversation (timings are presentation targets, not guarantees):

1. **30 s — Introduction:** open Neural Command Centre, orbit/zoom 3D brain, click VAANI/MAYA/Learning node; explain shared intelligence and actual activity.
2. **45 s — Guest interaction:** judge speaks/types in a supported language; observe event path VAANI → memory → inference → proposal → confirmation → receipt. Show real inventory/permission checks and delivery tracking where suitable.
3. **45 s — Teach the AI:** judge corrects an interpretation or provides preference in sandbox. Inspect validated memory and collected example, retry, distinguish retrieval from model learning. Launch or show a genuine reproducible small model run and measured candidate evaluation.
4. **45 s — Create a crisis:** judge increases occupancy/orders, disables robot or creates shortage using What-If/Digital Twin; inspect real simulated consequences.
5. **45 s — Operational intelligence:** MAYA shows prediction/restock rationale; compare baseline vs optimized fleet with same scenario. Show actual outcomes even if baseline wins.
6. **30 s — Prove learning:** model registry, actual artifacts/versions, source data, independent evaluation and rollback governance. Explain what is synthetic vs simulated vs real.

If training takes longer than presentation, use a previously generated **genuine** reproducible evaluation and start a real small job; show honest progress rather than promising completion in a fixed time. Have offline/demo fallback with clearly labeled local dataset, no network dependency for core demo if possible. Do not fake voice/provider or live hotel operations. Protect data on projected screen. Core pitch: “MEHMAAN does not just use AI APIs. It develops its own operational intelligence through experience, and judges can watch, interact with, measure and verify it.”

## 19. Handoff instructions for the other ChatGPT account

Upload this file into the existing MEHMAAN development chat (not a blank chat if possible). Add the shared original conversation link if available, but do not assume the other chat can ingest every interactive widget or access the link. This Markdown is the primary handoff; the original conversation is supplementary for exact visual appearance. The document includes the UI behaviors, data, chart examples and topology so they can be implemented without the old widgets. No source code changes were made while producing this blueprint.

### Copy-paste instruction to generate the final Codex prompt

> I planned a major upgrade for our existing MEHMAAN project in another ChatGPT conversation. I am uploading MEHMAAN_CORE_MASTER_BLUEPRINT.md as the complete cross-account handoff. Read the entire document carefully, including all seven approved features, every interactive UI concept, graph, example, Three.js specification, training methodology, data design, model storage, feedback loop, digital twin, explainability, governance, judge demo and acceptance criteria. Use your current knowledge of our actual repository, development progress and previous implementation decisions. Reconcile any changes since the reviewed branch and preserve working functionality. Do not treat this as a standalone new project. Our core requirement is actual ML training and operational integration from the start, together with an exceptionally immersive interactive 3D Neural Command Centre using Three.js. Every UI metric, animation and learning indicator must reflect real backend activity or explicitly labeled simulation; never use fake statistics, scripted learning or hardcoded accuracy. VAANI and MAYA must genuinely learn from validated experiences; separate memory learning from actual model updates. Generate a comprehensive implementation-ready Codex prompt that directs systematic development of the entire blueprint, including current repo audit, architecture, database migrations, APIs, training pipelines, model registry, UI and Three.js specifics, tests, deployment, security, feature flags, rollback and measurable acceptance criteria. Include phases and evidence for each phase. Do not omit any agreed feature; if a detail must change due to existing code or feasibility, explicitly explain the change and preserve the intended capability. Do not invent completed features or evaluation results. Keep optional advanced methods distinct from required outcomes. The final prompt must enable Codex to work on the real repo while preserving all existing working workflows.

## 20. Final completeness map

| Original discussion item | Blueprint location |
|---|---|
| Website brain, sensory/memory/learning/decision/action loop | 1, 3 |
| Guest vs operational intelligence, multi-agent architecture | 3–4 |
| All seven approved ideas | 4 |
| Actual repository and source integration points | 2, 9 |
| Model persistence, multiple specialized models, versioning | 5–8 |
| Thousands of inputs/expected outputs, synthetic generator, simulation, model examples, dataset split | 7 |
| Continuous learning, independent evaluation, model promotion/rollback | 8, 15, 17 |
| All original dashboard metrics/graphs and source composition | 11–12 |
| Interactive 3D brain and live feed, click nodes, real event mapping | 10–11 |
| Teach the Brain, judge correction and retry | 12, 18 |
| Virtual Hotel training lab and controls | 7, 12 |
| Brain evolution charts and registry | 12 |
| Visual memory graph and XAI | 13 |
| Site-wide AI heartbeat | 10, 13 |
| Side-by-side robot digital twin, what-if, RL panel | 4, 7–8, 14 |
| Six-tab navigation, dark Three.js UI, visual and accessibility requirements | 10–14 |
| Security, governance, rollout, tests and demo | 15–18 |
| Transfer prompt for other ChatGPT | 19 |

**End of blueprint.**
