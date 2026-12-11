# MEHMAAN — Intelligent Service Orchestration

The worker daily planner, notifications, shifts, and Reception workforce tools build on this service lifecycle. See the [workforce orchestration guide](INTELLIGENT-WORKFORCE-ORCHESTRATION.md).

Hotel-mode orders can now use a single guest order and ledger charge with independent Food & Beverage and Housekeeping & Guest Amenities fulfillment tasks. The existing guest session, VAANI confirmation, catalog, billing, stock, fleet and ROS interfaces remain the entry points for this workflow.

## Configuration and activation

Use these environment settings for an isolated hotel instance.

```dotenv
PAL_ACCESS_MODE=hotel
PAL_SERVICE_ORCHESTRATION=1
PAL_WORKER_DEPARTMENTS=worker=FNB,worker-2=HOUSEKEEPING
```

The existing `PAL_WORKER_ACCOUNTS` format maps usernames to SHA-256 hashes of individual passwords. Keep the existing general worker's username and credential. It defaults to FNB. Provision `worker-2` with an independent password of at least 32 characters. Provide the account hashes and Reception secret through the existing private environment configuration. The opt-in Ubuntu launcher can provision these automatically when credentials are absent. It stores the passwords in private `worker-password.txt`, `worker-2-password.txt` and `reception-password.txt` files under `${XDG_CONFIG_HOME:-$HOME/.config}/mehmaan-local/`. Sign in as `worker` and `worker-2` with their respective secrets. Custom account IDs use `PAL_WORKER_DEPARTMENTS`, for example `food-lead=FNB,amenities-lead=HOUSEKEEPING`.

Use a separate `PAL_DB_PATH` for a demo and leave `PAL_DATABASE_URL` empty for the ROS bridge. Existing PostgreSQL deployments continue to use their regular hotel state row. The migration adds optional fields to the existing document inside its normal write transaction. The opt-in is recorded in that hotel database on its first write. Once enabled, reopen that database with the same orchestration settings so the deadline monitor also starts. Historical orders retain their original lifecycle and IDs. The first application launch against a fresh database uses the existing catalog and stock defaults.

```powershell
npm.cmd ci
npm.cmd run dev
```

For live robotics, use the Ubuntu/ROS dependencies and workspace build. Rebuild the hotel packages to load the controller and layout changes. Run the following commands from the repository root. [Simulation setup guide](ROS2%20Simulation/README.md)

```bash
(cd "ROS2 Simulation/ws" && colcon build --symlink-install --packages-select mehmaan_phase0 mehmaan_hotel)
PAL_SERVICE_ORCHESTRATION=1 npm run dev:hotel
```

The Ubuntu commands follow the repository's existing launcher and build setup. Execution in this workspace was limited to Windows application tests and a synthetic ROS bridge.

## Lifecycle and ownership

```mermaid
flowchart TD
    A["VAANI or guest menu"] --> B["Validate real catalog, price and stock"]
    B --> C["Guest confirms parent order"]
    C --> D["Reserve stock and record one bill"]
    D --> E["Payment choice resolved or complimentary"]
    E --> F["FNB task"]
    E --> H["Housekeeping task"]
    F --> P["Accept, prepare, confirm items at pickup"]
    H --> P
    P --> Q["Floor queue ordered by readiness"]
    Q --> R["Robot stops and opens lid at reported pickup"]
    R --> S["Assigned worker confirms loading"]
    S --> T["Robot arrives and guest confirms collection"]
    T --> U["Parent completes after all collections"]
    T --> V["Robot docks before its next mission"]
```

| Department | Initial worker | Preparation | Catalog categories |
| --- | --- | --- | --- |
| FNB | Worker 1 | Chef’s pass, Saffron Court | Beverage, Snack and Meal. 21 orderable SKUs. |
| HOUSEKEEPING | Worker 2 | Guest amenities counter, Saffron Court | Bedding and Toiletry. Seven orderable SKUs. |

The centralized category registry uses the existing catalog, including distinct chai, tea, sandwich and water-volume SKUs. The existing unpriced toothbrush kit remains unorderable. Known categories are recorded on the confirmed parent so later catalog edits cannot change routing while payment is pending. Orders containing custom categories outside the registry use the prior fulfillment flow. Guest bills and inventory activity use the parent ID. Tasks carry their own line and value records and never independently deduct stock or create ledger entries. Parent cancellation and unpaid amendment use the existing policy. Once a child is reserved for delivery or physically delivered, changes need staff review. A new partial refund workflow and post-acceptance reassignment are outside the implementation.

Configured workers with valid authenticated sessions are eligible. Availability changes persist per username. The assigner prefers an eligible available worker with fewer unready assignments, then uses username as a stable tie-breaker. An offline worker's unaccepted tasks return to the department queue. A busy worker cannot accept a new task. Claim, preparation, preparation completion and station handoff are checked against the same department and task owner. Reception can reassign an unaccepted task to an online worker in that department. The API rechecks ownership for dashboard commands, voice transcript commands, loading and recovery.

Workers mark preparation complete before confirming the simulated staff transfer. Handoff time starts queue eligibility. Floors use first-ready, first-served and a task ID tie-breaker. ROS verifies the current destination, pickup, mission, physical stop and lid state for loading. Collection also requires the authorized stay and the controller's collection event. Only docking releases the robot reservation. The parent reports partial fulfillment after the first collection and completes after the last collection.

## Robot goals

Coordinates are floor-local metres and yaw in radians. Each floor runs its own controller.

| Rooms | Robot | FNB pickup | Housekeeping pickup |
| --- | --- | --- | --- |
| 101–108 | Robot 1 | FB-1 · (0.12, 0.04, 0) | HK-1 · (1.55, 0.04, 0) |
| 201–208 | Robot 2 | FB-2 · (−3.40, 6.80, 0) | HK-2 · (−2.00, 6.80, 0) |
| 301–308 | Robot 3 | FB-3 · (−3.40, 6.80, 0) | HK-3 · (−2.00, 6.80, 0) |

FNB goals reuse the existing floor loading poses. HK goals use distinct coordinates near the same loading infrastructure. The controller advertises supported pickup goals before the web dispatcher can reserve a managed task. It selects the configured goal by key and reports that key throughout the mission. Gazebo and the browser preview share the layout coordinates. The browser loader animation follows the reported pickup. Restaurant and landing animation represent staff activity. Items reach the station when the worker records the handoff.

All six station-to-room-and-dock navigation runs and all 48 pickup-to-room combinations remain physically unverified for this version. No new measured clearances, route timings, Gazebo success evidence or physical recovery evidence were collected. The ROS source retains the Room 102 legacy start command and loading pose.

## Progress, deadlines and reporting

- Guests see department progress, collection actions and a single order total. VAANI reads the latest persisted progress for that stay. This uses the existing dashboard polling and simulation feed. Separate delivery push notifications and external messaging were not implemented.
- Workers can use the queue, preparation and fleet views or send the same commands through the Worker Assistant. Try “Accept the order for Room 104,” “Start preparing the order for Room 104,” “The order for Room 104 is ready,” “The items for Room 104 have reached the loading station,” and “Confirm loading for Room 104.” The worker can also ask for a pickup, robot or arrival status and set availability.
- Reception sees both queues, eligible workers, deadline warnings, escalations and persisted department totals from Orders. Use Escalations to acknowledge alerts. Fleet shows the live robot and outstanding dispatch entries. Reception Assistant can report department queues, worker availability and overdue tasks. Reception reassignment and acknowledgment are dashboard actions.
- Acceptance has a one-minute default. Service defaults are five minutes for beverages and toiletries, seven for bedding, ten for snacks and twenty for meals. Override individual defaults with `PAL_SERVICE_SLA_MINUTES` as shown in `.env.example`. A task uses the longest allowance among its items. The clock starts when a free request is confirmed or the payment policy makes the paid request actionable. A warning is recorded at 80% of the service allowance. An acceptance, overdue service or recovery alert is deduplicated per task and alert type.
- The Node server periodically checks deadlines without a browser. Existing transactions also reconcile assignments and deadlines. Deployments that suspend their Node process require an external scheduler for continuous monitoring while idle.
- Reception analytics count requests, completed tasks and SLA breaches by department. Mean service time runs from actionable confirmation to successful collection. Service history keeps its breach once recorded. Expanded analytics such as stage percentiles, per-worker reporting, export and time filters remain open.

## Demonstration

Use independent browser profiles for Reception, FNB, Housekeeping and each guest stay. In Reception → Rooms, check in the rooms below and open each stay's generated guest invitation in its own profile. Sign in to each Worker dashboard. Use the Guest Assistant or menu and confirm each quote. Room billing is the simplest paid demo option. Set `PAL_SERVICE_SLA_SCALE=0.1` only for an isolated deadline demo.

| Demo | Input and observation |
| --- | --- |
| A | Room 104 requests two sandwiches and two coffees. Confirm ₹480. Worker 1 accepts, prepares and confirms FB-1 handoff. Watch Robot 1, load when it stops and confirm collection as the guest. |
| B | Room 206 requests two fresh towels and one extra blanket. Confirm the complimentary order. Worker 2 prepares the request and confirms HK-2 handoff for Robot 2. |
| C | Room 305 requests two coffees, a towel and a toothbrush. Confirm ₹205 once. Both workers prepare in parallel, confirm their own handoffs, and watch Robot 3 execute FB-3 and HK-3 deliveries in readiness order. Collect each delivery separately. |
| D | Submit coffee from Room 104 and towels from Room 206. Confirm both handoffs and observe independent reservations and delivery progress on Robots 1 and 2. |
| E | Submit towels from Room 104. Accept as Worker 2 and pause before handoff until the warning and deadline appear. Acknowledge in Reception, resume fulfillment, and verify the recorded breach survives collection. |
| F | Submit coffee from Room 104 and towels from Room 106. Complete both preparations and handoffs. Watch the Robot 1 queue and finish both collections, including docking between missions. |

The architectural preview is at `/simulation/preview`. The live worker route is linked from Prepare & Load. Guests can also use My Fleet. Open Reception Fleet to inspect floor activity and live telemetry.

## Acceptance evidence

The tests use temporary SQLite files, local authenticated route requests and synthetic controller telemetry. Text tests submit full guest turns through VAANI and assert canonical SKU, quantity, billing and department outputs. Synthetic telemetry validates web/bridge behavior and does not measure Nav2 or Gazebo. The Worker Assistant tests send transcripts directly, with live microphone and speech playback outside the automated evidence.

```powershell
node node_modules/vitest/vitest.mjs run --pool=threads --maxWorkers=2
npm.cmd run typecheck
npm.cmd run lint
git diff --check
```

| Case | Input or action | Result and evidence |
| --- | --- | --- |
| TC01 | Two coffees | PASS · ₹180 and one FNB task assigned to Worker 1. |
| TC02 | Two towels | PASS · ₹0, no charge and one task assigned to Worker 2. |
| TC03 | Vegetarian thali | PASS · ₹180 and FNB. Fixed the exact product name triggering a dietary clarification. |
| TC04 | Pillow and blanket | PASS · Both units in one complimentary housekeeping task. |
| TC05 | Toothbrush and toothpaste | PASS · ₹55 and housekeeping. |
| TC06 | Two coffees, towel and toothbrush | PASS · One ₹205 parent, two task IDs and one charge. |
| TC07 | Two sandwiches and two coffees | PASS · Four confirmed units, ₹480. |
| TC08 | Three teas and two 500 mL waters | PASS · Correct volumes, quantities and ₹220 total. |
| TC09 | Chai and tea | PASS · Distinct SKUs and ₹85 total. |
| TC10 | Fifteen sandwiches with three in stock | PASS · Existing stock response and no stock, charge or order write. |
| TC11 | Worker 1 sign-in on a mixed order | PASS · Only the FNB task is visible in that session. |
| TC12 | Worker 2 sign-in on the same order | PASS · Only the housekeeping task is visible in that session. |
| TC13 | Worker 1 claims a housekeeping task | PASS · Authenticated mutation rejected. |
| TC14 | Worker 2 claims an FNB task | PASS · Authenticated mutation rejected. |
| TC15 | Reception views the mixed order | PASS · Both task rows in the authenticated Reception response. |
| TC16 | Worker accepts by microphone | BLOCKED · Transcript reached the real handler and recorded acceptance. Live microphone verification was unavailable. |
| TC17 | Worker repeats acceptance | PASS · Same turn and fresh repeated command preserved the original acceptance timestamp. |
| TC18 | Worker 2 sets offline | PASS · Task stays queued, then assigns after availability returns. |
| TC19 | Worker asks for pending requests by microphone | BLOCKED · Per-worker queue isolation verified through dashboard API. Live microphone verification was unavailable. |
| TC20 | Worker completes preparation and handoff | PASS · Out-of-order and duplicate handoffs rejected. Successful handoff enabled dispatch. |
| TC21 | FNB for 104 | PASS · Resolver selects Robot 1 / FB-1. |
| TC22 | Housekeeping for 106 | PASS · Resolver selects Robot 1 / HK-1. |
| TC23 | FNB for 203 | PASS · Resolver selects Robot 2 / FB-2. |
| TC24 | Housekeeping for 206 | PASS · Resolver selects Robot 2 / HK-2. |
| TC25 | FNB for 301 | PASS · Resolver selects Robot 3 / FB-3. |
| TC26 | Housekeeping for 308 | PASS · Resolver selects Robot 3 / HK-3. |
| TC27 | Independent floor 1 and floor 2 work | PASS · Synthetic bridge held independent simultaneous Robot 1 and Robot 2 reservations. |
| TC28 | Both departments on Robot 3’s floor | PASS · Synthetic bridge reserved the second task after verified docking of the first. |
| TC29 | Mixed order for 305 | PASS · Bridge allocated distinct FB-3 and HK-3 commands on Robot 3. |
| TC30 | Loading before arrival | PASS · Synthetic bridge rejected both premature attempts. |
| TC31 | Load after stopped/open pickup telemetry | PASS · Correct worker confirmation issued the load command. Other department denied. |
| TC32 | Room arrival | PASS · Synthetic arrival changed the guest's department status to Awaiting collection. |
| TC33 | Guest collection | PASS · Synthetic collection confirmed through the real API and task completion persisted. |
| TC34 | First mixed task collected | PASS · Parent remains partially fulfilled. |
| TC35 | Second mixed task collected | PASS · Parent completes and billing still has one charge. |
| TC36 | Missed acceptance deadline | PASS · One acceptance alert per unaccepted task across repeated monitor runs. |
| TC37 | Deadline reaches 80% | PASS · Warning timestamp persisted for both role projections. |
| TC38 | Service allowance expires | PASS · Breach timestamp and service alert persisted. |
| TC39 | Overdue task completes | PASS · Completion persisted with historical breach intact in the database fixture. |
| TC40 | Repeated reconciliation | PASS · Alert count stable with one record per task and alert type. |
| TC41 | Reception acknowledgment | PASS · Actor and timestamp persisted in the real authenticated route. |
| TC42 | Robot obstruction recovery | BLOCKED · Existing synthetic controller recovery test passed. Live Nav2 obstruction requires Ubuntu and Gazebo. |
| TC43 | Reopen persistent storage with queued tasks | PASS · Reopened SQLite file restored task timing and both dispatch reservations could proceed. |
| TC44 | Different stay attempts collection and views an order | PASS · Other stay sees no order and collection is denied. |
| TC45 | Cross-department API mutation | PASS · Claim and loading attempts denied by the server. |
| TC46 | Hindi mixed text | PASS · Two coffees, one towel, ₹180, both departments. |
| TC47 | Gujarati mixed text | PASS · Two coffees, one towel, ₹180, both departments. |
| TC48 | Marathi mixed text | PASS · Exact test phrase now resolves both items after adding the Marathi towel alias. |
| TC49 | Reception analytics | PASS · Persisted completed and breached task counts returned by the real Reception route. |
| TC50 | Complete legacy regression and live simulation | BLOCKED · Automated legacy suite passed. Live navigation, preview rendering and hardware audio were outside the verified environment. |

Acceptance totals in the scopes above are **46 passed, 0 failed, 4 blocked and 0 not run**.

The automated suite passed 440 tests across 23 files, including 25 orchestration tests. TypeScript checks, ESLint and `git diff --check` passed.

## Changed components

- `lib/service-departments.ts` and `lib/pal/service-orchestration.ts` contain the service registry, assignment, deadlines, escalation and worker command logic.
- `lib/operations.ts`, `lib/pal/database.ts`, `lib/pal/access.ts` and `instrumentation.ts` handle the state migration, transaction integration, scoping and monitoring.
- `app/api/pal/route.ts`, `lib/pal/validation.ts`, `lib/pal/contracts.ts`, `lib/store.ts` and `lib/worker-requests.ts` expose the workflow through existing sessions and polling.
- `lib/pal/conversation.ts`, `lib/pal/guest-order-lifecycle.ts`, `lib/pal/guest-dietary.ts` and `lib/inventory.ts` handle guest and staff transcripts, progress and catalog name recognition.
- `front-desk/FrontDesk.tsx`, `front-desk/WorkerDashboard.tsx`, `front-desk/WorkerDeliveryControls.tsx`, `lib/guest-tracking.ts` and `lib/pal/worker-fleet.ts` supply the dashboard views and delivery guards.
- `ROS2 Simulation/phase2`, `phase3`, `phase4a/building.ts`, `phase5b/people.ts` and the hotel package layouts, scene generator and mission controller implement pickup goals, bridge validation and visualization.
- `.env.example` and `ROS2 Simulation/start-hotel.bash` document activation and provision isolated launcher accounts.
- `lib/pal/service-orchestration.test.ts` provides the isolated application and synthetic bridge checks.
