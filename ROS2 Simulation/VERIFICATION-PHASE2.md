# Phase 2 verification · Website delivery to Room 102

On December 6, 2026, the production build completed a local Guest → Staff → Guest delivery against Gazebo Fortress. A single ₹40 order, stock movement, app assignment and physical mission survived a discarded ROS start reply, two bridge restarts and a period with every browser tab closed.

| Identifier | Final UI run |
| --- | --- |
| Order | `2129df3a-648d-4612-8a23-bcf3d5b6d3ab` |
| Assignment command | `dispatch-2129df3a-648d-4612-8a23-bcf3d5b6d3ab` |
| ROS mission | `fdece0dea9d94d4e9264c60a1976b068` |
| Robot / stay | `robot_1` / Room 102 |

### Physical evidence

The verifier queried Fortress directly using `ign model -m delivery_robot --pose`. The controller independently checked its lidar-localized map pose with tolerances of 0.15 m and 0.16 rad. Each Nav2 goal returned status 4 (succeeded). The room and dock were verified at simulation times 468.700 s and 500.900 s respectively. [UI and Gazebo measurements](verification/phase2/ui.log) · [ROS events and bridge commands](verification/phase2/bridge.log) · [Launch log](verification/phase2/fortress.log)

| Stop | Gazebo position error | Gazebo heading error | Controller position / heading error |
| --- | ---: | ---: | --- |
| Loading pad | 0.062596 m | 0.031611 rad | 0.06091 m / 0.03358 rad |
| Room 102 | 0.060026 m | 0.006762 rad | 0.05387 m / 0.00340 rad |
| Reception dock | 0.057535 m | 0.027913 rad | 0.05547 m / 0.03094 rad |

The lid measured 1.24291 rad at both confirmations and 0.03723 rad at the start of each subsequent drive. The controller checked stopped odometry, position and live hinge feedback for handoff. It checked settled position and heading before declaring the dock complete. [Reception screenshot](verification/phase2/reception.png) · [Guest handoff screenshot](verification/phase2/at-door.png)

### App and fault checks

| Check | Result and evidence |
| --- | --- |
| Guest order, bill and stock | **Pass.** VAANI accepted “Two water bottles.” The guest confirmed the quote and chose Add to room bill. After docking, the stay had one order, one 4,000-paise room charge and one inventory movement from 60 bottles to 58. [Browser verifier](verification/phase2/ui.log) |
| Explicit assignment and retries | **Pass.** The staff button submitted the assignment. The verifier replayed its HTTP request and submitted the same logical assignment with a fresh HTTP request ID. Both resolved to the same ROS ID. The bridge abandoned the first start future before reading its reply. Its next snapshot reconciled that ID. Exactly one matching physical start was observed. [Bridge log](verification/phase2/bridge.log) |
| Session and role boundaries | **Pass.** A second browser context with its own billed water order saw busy. Its guest could neither read the first order or mission nor confirm collection. Its staff assignment left its own order queued and unassigned. Early handoff and a stale mission ID were rejected. The browser fleet endpoint rejected a close command. [Verifier and assertions](phase2/verify.mjs) |
| Bridge restart | **Pass.** With the bin open at loading, stopping only the bridge produced the offline message, disabled the load button and rejected a direct load request. The restarted bridge accepted the website confirmation for the existing mission. A second restart en route preserved the EN_ROUTE order. [UI log](verification/phase2/ui.log) · [App transitions](verification/phase2/website.log) |
| All browser tabs closed | **Pass.** After departure both contexts had zero pages. The verifier observed arrival via the server, then independently measured the same Gazebo pose twice, 3.2 seconds apart. The reopened session showed At your door. The guest confirmed collection and the robot returned. The final browser run observed zero workers or page errors. [UI log](verification/phase2/ui.log) |
| Room 1002 default | **Pass.** With ROS mode disabled the existing verifier ordered two bottles, billed ₹40, assigned Robot 1, loaded and collected the order in the MuJoCo demo. [Default browser log](verification/phase2/default-1002.log) |
| App checks | **Pass.** PAL passed 86 of 86 tests. Lint, typecheck and the production build exited successfully. [PAL](verification/phase2/test-pal.log) · [Lint](verification/phase2/lint.log) · [Typecheck](verification/phase2/typecheck.log) · [Build](verification/phase2/build.log) |
| Standalone Phase 1 | **Pass.** The original verifier completed three consecutive missions. Mission 2 encountered the temporary obstacle, entered recovery, retried and docked. The largest measured room and dock position errors were 0.068626 m and 0.062063 m. [Standalone regression](verification/phase2/phase1-regression.log) |

### Reproduction

The machine used Ubuntu 22.04.5 amd64, ROS 2 Humble, Fortress 6.18.0, ros_gz 0.244.27, Nav2 1.1.20 and Node 22.23.5. The production build used Next.js 16.3.4. The working checkout had the untracked Phase 0/1 and visual-reference folders. No applicable AGENTS.md was present. The tests used the existing symlink-installed ROS workspace, localhost domain 95 and a separate temporary PAL database per browser verifier. See the [setup README](README.md#phase-2--deliver-a-website-order-to-room-102) for terminal-by-terminal launch and environment commands.

The following commands were run from the checkout root. The launch ran in a separate terminal with the same ROS environment. The browser verifier starts and stops its own bridge and website. Repeated runs write to the selected evidence directory.

```bash
export PATH="$HOME/.local/bin:$PATH"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/ROS2 Simulation/.browsers"
unset MEHMAAN_SIMULATION
npm run test:pal
npm run lint
npm run typecheck
NEXT_TELEMETRY_DISABLED=1 npm run build
node "ROS2 Simulation/verify-room-1002.mjs"

source "ROS2 Simulation/phase2/local-env.bash"
# Separate terminal, also sourced
ros2 launch mehmaan_hotel hotel.launch.py
# Verifier terminal, sequentially
python3 -u "ROS2 Simulation/verify-phase1.py" --missions 3 --obstacle
node "ROS2 Simulation/phase2/verify.mjs"
```

### Bring-up findings

The first delivery completed physically while the role switch briefly mounted the default MuJoCo workers. The browser verifier failed its zero-worker assertion. The store now retains the active profile during role changes. The final delivery passed that assertion. [Initial verifier output](verification/phase2/initial/ui.log) · [Initial bridge](verification/phase2/initial/bridge.log) · [Initial app](verification/phase2/initial/website.log)

The first typecheck and lint runs parsed CMake's generated dependency files as TypeScript. The tool configurations now exclude the generated ROS workspace outputs. The final checks include the Phase 2 source. [Initial TypeScript errors](verification/phase2/typecheck-initial.log) · [Initial lint errors](verification/phase2/lint-initial.log)

### Changed files

Inside `ROS2 Simulation`:

- `phase2/bridge.py` and `phase2/local-env.bash` provide the local ROS client, event logging and reproducible environment.
- `phase2/profile.ts` and `phase2/server.ts` define the profile, reservation, retry identity, authorization and transactional reconciliation.
- `phase2/DeliveryDesk.tsx` and `phase2/desk.module.css` provide the role-aware delivery cards and confirmations.
- `phase2/verify.mjs` exercises the production website, injects faults and independently samples Gazebo.
- `ws/src/mehmaan_hotel/scripts/mission_controller.py` adds a keyed compare-and-start command and measured snapshots using the existing service schema.
- `.gitignore` excludes the local database and bridge credential. `README.md`, `VERIFICATION-PHASE2.md` and `verification/phase2/` contain instructions, results, logs and screenshots.

Outside that folder, nine integration files changed:

| File | Reason |
| --- | --- |
| `app/api/pal/route.ts` | Select the opt-in session cookie and room, serve the authenticated bridge, report connection state and handle retries. |
| `lib/pal/database.ts` | Expose the current demo scope and existing SQLite connection so the order and reservation commit atomically. |
| `lib/pal/access.ts` | Send ROS-profile delivery actions from manual and conversational entry points through the same permission checks. |
| `lib/pal/conversation.ts` | Limit the opt-in spoken fleet to one robot and distinguish assignment from readiness to load. |
| `lib/operations.ts` | Carry the optional simulation metadata and permit the Room 102 assignment in the profile while reusing the existing order reducer. |
| `lib/store.ts` | Keep the active profile during role transitions and suppress the browser fleet-close request in ROS mode. |
| `front-desk/FrontDesk.tsx` | Select the profile-specific queue and fleet views and prevent the MuJoCo runtime from mounting. |
| `eslint.config.mjs`, `tsconfig.json` | Scope web tooling to source files when the ROS workspace is built locally. |

### Operational limits

The opt-in profile supports one local SQLite website, one bridge and one simulated food robot. Bridge process restarts are covered by the live tests. A restarted controller with a different instance ID places an active reservation in recovery for local operator review. Full controller-loss recovery was not exercised in this run. A logged-in role switch is unnecessary for this demo: the Guest/Staff toggle controls both roles within the same browser session. A different session has a separate stay and its own stock and billing records. Independent Gazebo poses are verifier evidence only. Runtime localization remains the Phase 1 lidar-to-map matcher with wheel odometry. The web cards expose handoff and docking status; the dedicated 3D viewports are scheduled for Phase 3.
