# MEHMAAN CORE local demonstration

Use Node 22 or newer, Python 3.12 or newer and a disposable loopback PostgreSQL cluster. Start in the repository root. The fixture creates its own databases and uses a restricted runtime role. Keep credentials in the process environment or a private ignored file. Use the loopback test administrator for `CORE_TEST_POSTGRES_URL`. [Database setup](PHASE_01_CORE_AWAKENING.md)

```powershell
npm.cmd ci
py -3.12 -m venv .mehmaan/core-python
.mehmaan/core-python/Scripts/python.exe -m pip install -r brain/requirements.txt
$env:CORE_PYTHON=(Resolve-Path '.mehmaan/core-python/Scripts/python.exe').Path
$env:OPENBLAS_NUM_THREADS='1'
$env:CIRCLE_NODE_TOTAL='2'
$env:NEXT_TELEMETRY_DISABLED='1'
$env:MEHMAAN_BLOCK_SPEECH_NETWORK='1'
$env:UV_THREADPOOL_SIZE='2'
$env:NODE_OPTIONS='--max-old-space-size=768 --v8-pool-size=1'
node --require ./tooling/block-pal-network.cjs node_modules/next/dist/bin/next build --webpack
node tooling/verify-core-phase3.mjs --api-only --phase5 --final-dashboard
npm.cmd run verify:core:hotel
npm.cmd run verify:core
npm.cmd run verify:pal
npm.cmd run verify:talk
node tooling/verify-worker-flow.mjs
```

To verify the standalone Room 102 recorded replay, point the existing browser verifier at the local instance. Set `PREVIEW_PORT` to its port and `PREVIEW_EVIDENCE` to an existing output directory ending in a slash.

```powershell
node 'ROS2 Simulation/phase4a/verify-preview.mjs'
```

For an interactive session, configure the web and Python services with the verified local database and restricted CORE role, then run `npm.cmd run dev:core`. Use the local Reception and Worker accounts from the deployment’s private configuration. Create a new test stay and sign into it in a separate browser context. [Runtime startup and roles](PHASE_05_CONTINUOUS_LEARNING.md#startup-and-isolated-verification)

1. In Guest, ask VAANI for coffee and towels, ask for the room balance while the quote is pending, then explicitly confirm. Verify one receipt and look for the corresponding action activity in CORE.
2. Consent to stay memory, save an eligible preference and request a recommendation. Inspect the relevant eligible options. In the teaching sandbox, correct a genuine misinterpretation if one occurs and retry the instruction. The scoped correction is a memory lookup. Use Training Laboratory and Brain Evolution for parameter-learning evidence.
3. In Reception, ask for fixture stock and tomorrow’s allocation outlook. Check provenance and coverage in Predictive Operations. Compare the inventory before and after the advice. In Worker Assistant, ask for cleaning on a named floor, claim an eligible listed task by ordinal and confirm. Complete the task and inspect it from Reception.
4. Open Digital Twin, run **Inventory shortage**, compare both policies, and inspect the timeline and assumptions. Ask MAYA for the shortage scenario. Set available robots to zero in a separate run to see simulated human deliveries when workers are available.
5. Inspect the fixture’s actual model decisions and dataset lineage. An inferior candidate should remain rejected. An approved fixture candidate can be activated and rolled back through Governance. Check the scope before controlling a model.
6. Inspect the confirmed order status and use the Room 102 recorded replay. Live assignment requires the existing bridge and current telemetry. Run checkout and confirm the old session is revoked, cleanup completes and a new stay has independent context.

For owner-operated speech acceptance, use an approved test microphone, provider and accounts. Repeat an ordinary order, an ambiguous bottle request, a pending-order billing question and an interruption in English, Hindi, Gujarati, Hinglish and Gujarati-English. Check the transcript, item and quantity, actual synthesis, explicit confirmation and exactly one receipt. Record microphone, provider, interruption and timing results separately from the automated mocked trials.

For deployment, store models on a private persistent mount and configure the protected artifact adapter, trusted publisher signing key, verification key and local cache through the existing artifact settings. Verify SHA-256 and signature before loading and keep serializer and dependency versions compatible. Missing or unverifiable artifacts leave bounded fallbacks available. [Artifact configuration](PHASE_05_CONTINUOUS_LEARNING.md#artifact-storage-and-pal-access) · [Environment variable names](../../.env.example)

[Six-tab screenshots](PHASE_08_NEURAL_COMMAND_CENTRE.md#screenshots-from-the-disposable-fixture)

[VAANI compound quote](../../.mehmaan/final-worker-evidence/vaani-compound-preview.png) · [MAYA fixture stock and outlook](../../.mehmaan/final-worker-evidence/maya-stock-outlook.png) · [Worker housekeeping claim](../../.mehmaan/final-worker-evidence/worker-housekeeping-claim.png) · [Recorded Room 102 delivery](../../.mehmaan/final-replay-evidence/replay-room102.png)
