# Working on MEHMAAN CORE

Prioritize multilingual VAANI, MAYA and Worker Assistant workflows. Make contextual follow-up and task completion verifiable with provider-free transcript fixtures before comparing live speech. Keep robot work focused on existing dispatch, verified telemetry, handoff and human fallback. Dedicated robot ML and controller changes are deferred. [Voice-agent audit and implementation sequence](PHASE_06_0_VOICE_AGENT_READINESS.md)

Use a feature branch such as `feature/mehmaan-core-phase-1` and review `git status` before you begin. Keep team changes in their existing files and coordinate migration numbers before opening a pull request. Use the existing migration runner and add new SQL files after the highest applied version.

| Work area | Ownership boundary | Shared contract |
| --- | --- | --- |
| PAL sensors | `lib/intelligence/events.ts` and the two PAL integration points | Committed state, server-issued session context, and versioned redacted event payload |
| Database | `brain/migrations/` and `tooling/database.mjs` | PostgreSQL scope, append functions, stream cursors and event idempotency |
| Experience collection | `brain/worker.py` and `brain/experiences.py` | Leased outbox, scoped feature schemas and evidence references |
| Training and model lifecycle | `brain/learning/` and `brain/migrations/0004_training_laboratory.sql` | Versioned synthetic snapshots, scoped jobs, artifacts and model promotion |
| VAANI memory and ranking | `brain/memory/`, `lib/intelligence/memory/`, and migration 0005 | Server-derived stay subjects, PAL-filtered candidate sets, consent and outcome evidence |
| Stay memory lifecycle | `brain/memory/lifecycle.py`, `lib/intelligence/memory/lifecycle.ts`, and migrations 0006–0007 | Transactional checkout revocation, durable scoped cleanup, closed-stay write protection, and aggregate Reception visibility |
| Room operations | `lib/hotel/lifecycle.ts`, PAL access and checkout, Reception Rooms, Worker Assistant queue | Canonical room readiness, reservations and housekeeping under the existing PAL state lock |
| Predictive MAYA | `lib/intelligence/operations.ts`, `brain/operational_demand.py`, migration 0008 and the Digital Twin operations route | Observed allocations, bounded shadow inference, scope-restricted activity and review |
| Agent context and voice | `lib/agents/`, `lib/pal/`, `front-desk/Pal.tsx` and `front-desk/turn-end.ts` | Versioned role-bound focus, revalidated PAL confirmations, authenticated transcript fixtures and recorded voice timing |
| Assistant activity | `lib/intelligence/events.ts`, migration 0010 and Neural Overview | Redacted scoped events and action receipts, with no transcript exposed to the dashboard |
| Continuous learning and governance | `brain/learning/continuous.py`, `brain/learning/governance.py`, migration 0009 and the existing training worker | Scoped eligibility, versioned allocation outcomes, bounded scheduling, benchmark comparisons and authorized recovery |
| Python query API | `brain/main.py` and `brain/database.py` | Bearer-authenticated server calls and bounded scoped reads |
| Web API | `app/api/core/` and `lib/intelligence/` | PAL staff authorization and JSON/SSE contracts |
| Visualization | `front-desk/intelligence/neural-renderer.ts` and `NeuralScene.tsx` | Stable subsystem IDs, event signals and camera interface |
| Memory Explorer and teaching | `front-desk/intelligence/memory/` | Isolated teaching scope, inspected records, event-driven graph and 2D controls |
| Dashboard | `front-desk/intelligence/` | Shared activity, experience and metric types |
| Robotics | Existing simulator and PAL state transitions | Mission phase events with simulation provenance |
| Hotel architecture | `config/hotel/mehmaan-layout.json`, `lib/hotel/layout.ts`, `brain/hotel_layout.py` | 24 guest rooms, three physical floors, existing geometry and navigation references |

Run the relevant focused tests, then PAL regressions before sharing changes. Use disposable PostgreSQL databases and isolated browser sessions. Host the Python API on loopback and keep the worker in a separate process. Use the restricted runtime role for either process and the verified direct connection for migrations. Store generated artifacts, credentials, environments, and test evidence in ignored paths.

## Master blueprint traceability

| Blueprint capability | Implementation through Phase 9 |
| --- | --- |
| Central intelligence engine | Committed events, readable scoped evidence and independent worker. The document below records the verified integration. |
| Multilingual intent learning | Character n-gram inference with abstention and PAL validation. The teaching flow stores scoped exact-match correction evidence. |
| Personalized recommendation | Stay consent, explicit and observed preferences, model-compatible development ranking, exposed options and explicit outcome evidence. |
| Inventory demand | Chronological synthetic evaluation, uncensored allocation baseline, restock estimates and a scoped shadow comparison on eligible hotel inputs. |
| Robot ETA | Versioned ETA contract and existing status/baseline reporting. Dedicated model work is deferred. |
| Dispatch optimization | Existing authorized dispatch and assignment observations. Dedicated scheduling research is deferred. |
| Voice-agent readiness | Role-specific transcript tests, mocked browser timings and a staged roadmap for context, language, tools, latency and delivery integration. |
| Anomaly detection | Synthetic detector retained. Hotel inventory movement rules have an evidence inspector and explicit Reception review. |
| Persistent AI memory | PostgreSQL and restrictive subject RLS, structured retrieval, withdrawal, expiry, an evidence inspector, and a synthetic teaching graph. Active stay identity scopes personal memory across room transfers. |
| Stay privacy and lifecycle | Checkout revokes guest access and enqueues durable cleanup in the same transaction. A closed-stay marker rejects late writes. Each arrival receives an isolated session. Cross-stay memory requires a verified durable identity and explicit consent. |
| Synthetic data, training, and evaluation | Seeded experience generation, held-out splits, four fitted model families, baseline gates and registry history. |
| Neural Overview and live inspection | Staff route, SSE and Three.js geometry, with scoped training and inference signals. |
| Training Laboratory and Brain Evolution | Persisted jobs, 3D lineage with an accessible inspector, versioned evaluation and automatic development recommendation training from eligible synthetic feedback. |
| Audit, model governance and safety | Scoped development approvals, independent artifact and benchmark checks, atomic activation, rollback, terminal memory cleanup recovery and protected governance audit reads. |
| Prediction monitoring | Reconciled operational allocation outcomes, coverage, absolute error and SKU distribution comparisons at sufficient sample counts. |
| Future judging demonstration | PAL-to-dashboard capture and a synthetic model lifecycle with persisted evaluations. |
| Canonical property | Reception, training and Digital Twin use the same 24-room, three-floor hotel registry. |
| Operational Digital Twin | The Python engine runs two policies on one seeded workload. CORE persists the scenario, completion and ineligible simulation evidence. Reception inspects saved outcomes and room transitions, and MAYA reads scoped completed runs. |
| Room readiness, reservations and workload | PAL persists booking, cleaning and maintenance state, and derives occupancy from the active stay. Current floor workload comes from committed service, order and housekeeping tasks. |

[Phase 1 implementation and operations](PHASE_01_CORE_AWAKENING.md)

[Phase 2 training and verification](PHASE_02_INITIAL_LEARNING.md)

[Phase 2.5 canonical hotel](PHASE_02_5_HOTEL_STANDARDIZATION.md)

[Phase 3 memory, VAANI integration and isolated verification](PHASE_03_SELF_LEARNING_VAANI.md)

[Phase 3.1 guest privacy and checkout lifecycle](PHASE_03_1_MEMORY_LIFECYCLE.md)

[Phase 4 Predictive MAYA and room operations](PHASE_04_PREDICTIVE_MAYA.md)

[Phase 5 continuous learning and AI governance](PHASE_05_CONTINUOUS_LEARNING.md)

[Phase 6.0 voice-agent readiness audit](PHASE_06_0_VOICE_AGENT_READINESS.md)

[Phase 6 implementation and verification](PHASE_06_ADVANCED_VOICE_AGENTS.md)

[Phase 6.1 planner, voice measurement and evaluation](PHASE_06_1_VOICE_AGENT_FINALIZATION.md)

[Phase 6.2 VAANI stabilization and semantic evaluation](PHASE_06_2_INTELLIGENCE_STABILIZATION.md)

[Phase 7 isolated operational scenarios](PHASE_07_DIGITAL_TWIN.md)

[Phase 8 Neural Command Centre](PHASE_08_NEURAL_COMMAND_CENTRE.md)

[Phase 9 final integration](PHASE_09_FINAL_INTEGRATION.md)

[Final demonstration and startup](FINAL_DEMONSTRATION_GUIDE.md)
