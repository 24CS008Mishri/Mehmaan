# Phase 4B · Ground-floor deliveries

## What runs locally

The hotel reserves one food robot for one order. The claiming Worker selects **Assign food robot** and confirms loading at reception. Only the guest checked into the order’s stay can confirm collection. The reservation lasts through the return leg and releases after Nav2 succeeds, the robot stops within the dock tolerances and the controller reports a completed delivery. The reception gallery, room door poses, handoff targets, loading pad, dock and occupancy-map geometry share one layout. The robot follows wheel odometry corrected by lidar matching against the occupancy grid. Fortress model poses are independent verifier observations. [Layout](ws/src/mehmaan_hotel/config/ground-floor.json) · [Route eligibility](phase4b/routes.ts)

The gallery opens beyond the original Room 102 turn. The dock, loading pad, approach to Room 102 and its east-facing handoff retain their recorded coordinates. The live Three.js scene uses the Phase 4A hotel, highlights the mission destination and displays current pose and measured lid angle. The recorded Room 102 delivery still replays on the preview’s ground-floor canvas.

## Physical results

Each measured mission visits loading, its room and the dock. Position errors are metres, heading errors are radians. Limits at both destinations are **0.15 m and 0.16 rad**. The clearance column gives a conservative horizontal distance between the robot’s circumscribed footprint and the nearest wall or fixture at the handoff. The verifier also checks each room’s configured centre-to-door clearance. Nav2 result 4 means succeeded and 6 means aborted.

| Room | Result | Mission ID | Nav2 loading / door / dock | Door error (m / rad) | Dock error (m / rad) | Clearance (m) |
| --- | --- | --- | --- | --- | --- | --- |
| 101 | PASS | `3f6fafe724354ed78a78175856342167` | 4 / 4 / 4 | 0.053986 / 0.076106 | 0.062139 / 0.053263 | 0.5329 |
| 102 | PASS | `8e2154d28d764d5c8194eea9d8af2fd7` | 4 / 4 / 4 | 0.064805 / 0.027503 | 0.057412 / 0.002693 | 0.4041 |
| 103 | PASS | `c246ffeed7514e97a0d7aab8b5d245a4` | 4 / 6→4 / 4 | 0.059865 / 0.064224 | 0.063712 / 0.030123 | 0.5342 |
| 104 | PASS | `c2c7fce26f2349d48c186fd1f2a6746e` | 4 / 4 / 4 | 0.059809 / 0.066964 | 0.054463 / 0.062473 | 0.5354 |
| 105 | PASS | `c0750d98db5144fc9788393a6cf7fe03` | 4 / 4 / 4 | 0.054251 / 0.052876 | 0.059017 / 0.038713 | 0.5334 |
| 106 | PASS | `5ed0b29e548c4a7b94bc079f547dd1b4` | 4 / 4 / 4 | 0.057065 / 0.035054 | 0.059400 / 0.050583 | 0.5359 |
| 107 | PASS | `3c9feb00f51f45eaa464b8d64da101df` | 4 / 4 / 4 | 0.055806 / 0.044974 | 0.056908 / 0.026943 | 0.5353 |
| 108 | PASS | `2e978518dee349d1a45e7d384ee22da9` | 4 / 4 / 4 | 0.063111 / 0.064084 | 0.060526 / 0.050113 | 0.5371 |

All eight round trips completed consecutively on one headless launch. The largest position error across the sixteen door and dock measurements was 0.064805 m. The largest heading error was 0.076106 rad.

All sixteen loading and collection waits showed zero translation and zero yaw drift at the verifier’s six-decimal precision.

The verifier queries `ign model -m delivery_robot --pose` while stopped. It checks movement during the loading and collection waits, tries an early collection, and tries to start another destination while the robot is at loading. The controller requires linear speed below 0.025 m/s and angular speed below 0.05 rad/s, pose inside tolerance for 0.5 s, and joint feedback at the open limit before accepting a handoff. Its motion gate requires closed-lid feedback. [Physical events and independent measurements](verification/phase4b/routes-continued.log)

## First Room 108 delivery and recovery checks

The first direct Room 108 mission was `75244a25cb3f472c8749311ca257b6db`. The independent errors were 0.061282 m / 0.028044 rad at the door and 0.056800 m / 0.008713 rad at the dock. The first verifier stopped at collection on a missing optional geometry library. I replaced that dependency with segment-distance arithmetic and resumed the same stationary mission. [First Room 108 log](verification/phase4b/108.log)

The first authenticated Room 108 mission was `111ef4a21b7347b7846b2dcd6f65d6d0`. Reception saw its destination. The Worker claimed and assigned it, loaded the open bin, and the Room 108 guest collected it at the door. The Room 102 guest received HTTP 403 for the other mission and its collection attempt was rejected. Room 102 waited for the robot, then completed mission `1ba036667b274571b28b5669063cb382`. The upper-floor Room 201 retained its paid queued order and the route blocker. Both delivered orders had one paid charge and one inventory movement of −2 water bottles each. [Browser audit](verification/phase4b/hotel.log) · [Bridge and Nav2 events](verification/phase4b/bridge.log)

On the earlier isolated launch, Room 101 reached its door before Gazebo lost multicast connectivity and the verifier timed out during return. That attempt is excluded from the measurement table. The restarted acceptance launch bound Gazebo to loopback. The local hotel launcher now also binds the loopback interface. [Interrupted attempt](verification/phase4b/routes.log)

On the Room 103 mission, the verifier inserted a visible, solid 1.82 m barrier across the gallery at x=7.70 m. Nav2 could no longer plan to the room and returned status 6. Fortress measured the stopped robot at (4.73021, 6.30651), with zero measurable translation or rotation over 1.2 s. After the verifier removed the barrier, `retry` kept the mission ID and destination. Nav2 returned status 4 at the room and dock. [Barrier, stationary samples and retry](verification/phase4b/routes-continued.log)

## Browser and hotel checks

The final production app ran against the same ROS launch immediately after the eight measured deliveries. Before assignment, Reception → Fleet showed a connected robot at the charging dock while displaying the queued Room 102 order. The Worker claimed both orders through Request Queue. A second Worker’s assignment and loading attempts were rejected. While 108 held the robot, dispatch to 102 was rejected and the Room 102 guest received no robot pose. Each guest was denied both viewing and confirming the other mission. The Room 201 order remained queued with **No verified robot route** and had no ROS mission. After both deliveries, Fleet displayed the docked robot again. The database audit counted one paid charge and one stock deduction per order. [Final authenticated run](verification/phase4b/final/hotel.log) · [Mission and command logs](verification/phase4b/final/bridge.log)

| Room | Final authenticated mission | Rendered pose at collection (x m, y m, yaw rad) | Measured lid (rad) |
| --- | --- | --- | --- |
| 108 | `5f931f31823b4422b5b874a7c6d0811c` | 14.2835, 7.1515, 1.6291 | 1.2429 |
| 102 | `f630f1f585804074a93b22b8bb21cbf3` | 5.4024, 4.0927, −0.0340 | 1.2429 |

[Reception Fleet before assignment](verification/phase4b/final/reception-fleet.png) · [Room 108 handoff](verification/phase4b/final/room108-handoff.png)

The standalone preview showed eight distinct labels plus the service lift on each floor at 1440 px and 390 px. The verifier exercised play, pause, follow, seeking to the Room 102 collection and dock, and returning to the same rotated ground-floor view. It recorded collection at (5.4065, 4.0923) with a 1.2429 rad lid angle, zero PAL requests and zero page errors. [Browser log](verification/phase4b/preview.log) · [Preview screenshots](verification/phase4b/preview)

All 196 tests passed across 16 test files, including a new reservation test for missing or mismatched destination feedback. The PAL subset passed all 86 tests. ESLint, TypeScript, the production Next build, Python compilation and `git diff --check` passed. [All tests](verification/phase4b/tests.log) · [PAL tests](verification/phase4b/pal.log) · [Lint](verification/phase4b/lint.log) · [Typecheck](verification/phase4b/typecheck.log) · [Build](verification/phase4b/build.log)

The original hotel’s complete SQLite payload in `pal_state` row 2 had the same SHA-256 digest before and after verification, including its rooms, stays, orders, charges, inventory and invitations. Both original Room 102 orders remain paid. Order `34672e60…` was already complete at preflight and `29a8f903…` was queued. The local hotel had an empty reservation and a verified idle dock before its service restart. [Read-only record audit](verification/phase4b/original-records.log)

To repeat the payload check from the checkout, run the following read-only query.

```bash
python3 - <<'PYTHON'
import hashlib, sqlite3
db = sqlite3.connect('file:.mehmaan/pal.sqlite?mode=ro', uri=True)
payload, = db.execute('select payload from pal_state where id=2').fetchone()
print(hashlib.sha256(payload.encode()).hexdigest())
PYTHON
```

## Reproduce

These commands run from the checkout root using Node 22.23.5, Ubuntu 22.04 amd64, ROS 2 Humble, Gazebo Fortress 6.18.0, ros_gz 0.244.27 and Nav2 1.1.20.

```bash
export PATH="$HOME/.local/bin:$PATH"
source /opt/ros/humble/setup.bash
(cd "ROS2 Simulation/ws" && colcon build --symlink-install --packages-select mehmaan_hotel)
source "ROS2 Simulation/ws/install/setup.bash"
export ROS_DOMAIN_ID=98 ROS_LOCALHOST_ONLY=1 IGN_PARTITION=mehmaan-4b IGN_IP=127.0.0.1
ros2 launch mehmaan_hotel hotel.launch.py
```

In the command shell, source both setup files and export the same domain, partition and loopback variables. Run each verifier after the robot is at its verified dock. The eight-room acceptance used a requested real-time factor of 2 during Room 101, with the original physics step.

```bash
ign service -s /world/hotel_ground/set_physics --reqtype ignition.msgs.Physics --reptype ignition.msgs.Boolean --timeout 3000 --req 'real_time_factor: 2 max_step_size: 0.004'
python3 -u "ROS2 Simulation/phase4b/verify-routes.py" 101 102 103 104 105 106 107 108 --block-room 103
export PLAYWRIGHT_BROWSERS_PATH="$PWD/ROS2 Simulation/.browsers"
npm run build
node "ROS2 Simulation/phase4b/verify-hotel.mjs"
export PREVIEW_EVIDENCE="$PWD/ROS2 Simulation/verification/phase4b/preview/"
mkdir -p "$PREVIEW_EVIDENCE"
PREVIEW_PORT=3000 node "ROS2 Simulation/phase4a/verify-preview.mjs"
npx --no-install vitest run
npm run test:pal
npm run lint
npm run typecheck
npm run build
git diff --check
```

The initial direct check used `verify-routes.py 108` on domain 98 before the first authenticated pair. A repeat of the authenticated pair used domain 99, partition `mehmaan-4b-ui`, and `PHASE4B_EVIDENCE="$PWD/ROS2 Simulation/verification/phase4b/regression"`. The final run used domain 98 and `PHASE4B_EVIDENCE="$PWD/ROS2 Simulation/verification/phase4b/final"`. All authenticated runs used port 3031, generated credentials and fresh temporary hotel database. The normal local hotel uses port 3000 and domain 95.

## Phase 4B files

Paths in this table are relative to `ROS2 Simulation/` unless prefixed by “checkout”.

| Area | Files touched in Phase 4B |
| --- | --- |
| ROS layout, scene, navigation and controller | `ws/src/mehmaan_hotel/config/ground-floor.json`, `ws/src/mehmaan_hotel/launch/scene.py`, `ws/src/mehmaan_hotel/launch/hotel.launch.py`, `ws/src/mehmaan_hotel/scripts/mission_controller.py` |
| Reservation, commands and dashboard | `phase2/profile.ts`, `phase2/server.ts`, `phase2/bridge.py`, `phase2/DeliveryDesk.tsx`, `phase2/ros-env.bash`, `start-hotel.bash` |
| Live feed, renderer and preview | `phase3/feed.ts`, `phase3/types.ts`, `phase3/Simulation.tsx`, `phase3/hotel.ts`, `phase4a/building.ts`, `phase4a/viewer.ts`, `phase4a/preview.module.css`, `phase4a/verify-preview.mjs`, `phase4b/live-viewer.ts`, `phase4b/routes.ts` |
| App integration (checkout) | `app/api/pal/route.ts`, `front-desk/StayAccess.tsx`, `front-desk/WorkerDeliveryControls.tsx`, `lib/operations.ts`, `lib/worker-requests.ts`, `lib/pal/access.ts`, `lib/pal/hotel-access.ts`, `lib/pal/worker-fleet.ts` |
| Verification and setup | `phase4b/verify-routes.py`, `phase4b/verify-hotel.mjs`, `phase4b/reservation.test.ts`, `README.md`, `VERIFICATION-PHASE4B.md`, logs and screenshots in `verification/phase4b/` |

The upper floors and lift remain architectural previews. Gazebo models the navigable corridor, reception, door recesses and obstructions. The furnished rooms and exterior are shown in the website model. Actual hotel deliveries require the local ROS bridge and fresh telemetry.
