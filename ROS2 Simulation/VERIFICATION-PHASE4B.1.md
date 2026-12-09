# Phase 4B.1 · Dynamic obstacles and Staff Fleet LiDAR

## Scope and operation

One robot uses the eight existing ground-floor routes and the existing LiDAR-to-occupancy-grid localizer. Ordinary deliveries start in an empty corridor. The verifier can introduce one pedestrian or luggage cart in an isolated Fortress instance. Only the verifier knows the actor's name and location. The controller consumes LaserScan, measured lid angle, odometry, TF, mission state and Nav2 commands.

**Reception → Fleet → LiDAR view** opens the robot-up inset. Dots are measured hits, rings are spaced 0.5 m apart, red and amber show longitudinal stop and slow zones, and the dashed forward rectangle shows where crossing motion is monitored. The Nav2 path appears in gold when fresh and when a scan-time map transform is available. A path-change message requires three consecutive path samples displaced more than 0.26 m from the preceding same-leg polyline. Trimming a driven prefix does not count. The guest endpoint omits diagnostics. A guest with a matching assigned mission can receive the brief corridor-wait status.

## Measured signal and command paths

- Fortress 6.18.0 publishes 720 planar rays at 12 Hz. The Humble ros_gz 0.244.27 bridge reads `/hotel/scan_raw`. Robot I/O publishes `sensor_msgs/msg/LaserScan` on `/scan` with frame `laser`. Nav2 1.1.20 uses that scan in both costmaps, marking to 3.8 m and ray-clearing to 5 m. The rectangular 0.36 × 0.316 m footprint has 0.015 m costmap padding and 0.45 m inflation in the 1.80 m gallery. [Installed interfaces](verification/phase4b1/interfaces.log)
- Nav2 publishes to `/hotel/nav_cmd_vel`. The mission controller is the only ROS publisher on `/hotel/cmd_vel`, with ros_gz as its sole subscriber. It checks goal ownership, closed lid, pose, scan age under 0.60 s and command age under 0.35 s. It republishes zero at 20 Hz when held. The gate scales near-obstacle translation and turning together. Within ±0.205 m of the longitudinal axis, the slow and stop distances are 0.72 m and 0.42 m from the sensor. A shift of unmapped returns across the approach sector can also request a two-second yield. Each new measured shift can extend it. [Endpoint graph](verification/phase4b1/drive.log)
- The staff bridge sends every eighth beam and at most 120 points of the current path. The server expires the scan at 0.60 simulated seconds, and expires a disconnected or paused bridge after 1.5 wall seconds. Gazebo model positions and contact counters are verifier inputs only.

## Reproduce

From the checkout root, follow the two-terminal environment and launch in the [setup README](README.md#phase-4b1--lidar-and-corridor-encounters). The independent all-room run used domain 91 and partition `mehmaan-4b1-accept-routes`; the resumed actor run used domain 92 and partition `mehmaan-4b1-accept-actors`. Use the same domain and partition as the target launch in every verifier shell. The first crossing and cart measurements used domain 96. The final authenticated run used domain 94 and partition `mehmaan-4b1-browser`, initially at real-time factor 1 and then 1.7 after the crossing. These runs used the original physics step of 0.004 s, with requested real-time factors between 1 and 2.

```bash
D="ROS2 Simulation/verification/phase4b1"
ign service -s /world/hotel_ground/set_physics --reqtype ignition.msgs.Physics --reptype ignition.msgs.Boolean --timeout 5000 --req 'real_time_factor: 1.5 max_step_size: 0.004'
ros2 topic info /hotel/cmd_vel -v
for kind in clear crossing cart block stale; do
  python3 -u "ROS2 Simulation/phase4b1/scenarios.py" "$kind" > "$D/final/$kind-new.log" 2>&1 || break
done
python3 -u "ROS2 Simulation/phase4b/verify-routes.py" 101 102 103 104 105 106 107 108
export PATH="$HOME/.local/bin:$PATH" PLAYWRIGHT_BROWSERS_PATH="$PWD/ROS2 Simulation/.browsers"
npm run build
PHASE4B1_CROSSING=1 PHASE4B_EVIDENCE="$PWD/$D/web-repeat" node "ROS2 Simulation/phase4b/verify-hotel.mjs"
PREVIEW_EVIDENCE="$PWD/$D/preview/" node "ROS2 Simulation/phase4a/verify-preview.mjs"
npm run typecheck
npm run lint
npx --no-install vitest run
git diff --check
```

## What changed

All Phase 4B.1 source and evidence are under `ROS2 Simulation/`. The repository already had other tracked and untracked work.

| Files relative to that directory | Change |
|---|---|
| `ws/src/mehmaan_hotel/config/nav2.yaml`, `ws/src/mehmaan_hotel/launch/scene.py` | Costmap inflation and per-collision Fortress contact sensors |
| `ws/src/mehmaan_hotel/scripts/robot_io.py`, `mission_controller.py` in the same directory | Opt-in scan interruption, scan-based gate, path and telemetry |
| `phase2/bridge.py`, `phase2/server.ts` | Same-leg path comparisons and validated, expiring diagnostics |
| `phase3/Simulation.tsx`, `phase3/feed.ts`, `phase3/types.ts`, `phase4b1/LidarView.tsx` | Reception inset and scoped guest status |
| `phase4b1/scenarios.py`, `phase4b1/check-evidence.py` | Physical encounters, independent sampling and offline acceptance checks |
| `phase4b/verify-hotel.mjs`, `phase4b1/capture.mjs` | Opt-in authenticated crossing capture |
| `README.md`, this report, `verification/phase4b1/` | Setup, measured evidence and browser captures |

## Headless acceptance

Every row completed loading, room handoff and verified docking under one mission ID. Each leg had a successful Nav2 result. The two error columns report independent Gazebo position error in metres and absolute heading error in radians. The clearance columns are conservative lower bounds in metres. There were zero robot–actor contacts, with positive floor-contact instrumentation in all five runs.

| Scenario and raw log | Mission ID | Door m / rad | Dock m / rad | Actor gap | Sampled static gap |
|---|---|---:|---:|---:|---:|
| [clear](verification/phase4b1/final/clear-repeat.log) | `d988502395934888b67350df5ed9e424` | 0.0602 / 0.0552 | 0.0612 / 0.0159 | — | 0.225 |
| [crossing](verification/phase4b1/final/crossing.log) | `3f5d3c8d06194a4696e7c02dfa7f364b` | 0.0612 / 0.0147 | 0.0628 / 0.0264 | 0.147 | 0.201 |
| [cart](verification/phase4b1/final/cart.log) | `ac06528a887c457a83b4d003a7ca78ec` | 0.0616 / 0.0045 | 0.0614 / 0.0408 | 0.234 | 0.218 |
| [block](verification/phase4b1/final/block-repeat.log) | `d8145f24d92241b5a568ec11f6cb73ad` | 0.0643 / 0.0035 | 0.0627 / 0.0334 | 1.853 | 0.224 |
| [stale](verification/phase4b1/final/stale-repeat.log) | `eeca3eeaa80444d4a7878cd20f2d4bbb` | 0.0604 / 0.0124 | 0.0611 / 0.0082 | — | 0.227 |

- **Crossing pedestrian.** The gate held from 193.212 through 196.316 simulated seconds. The sampled independent pose stayed still for at least 1.77 wall seconds before motion resumed. There were 1,984 matching beam returns. Tight clearance is flagged below.
- **Partially obstructing luggage cart.** At map x = 8.00 m the actual outbound robot crossed at y = 7.173 m; the instrumented clear run crossed at y = 6.554 m. The measured detour was **0.619 m**. The published plan at that section ranged from y = 6.400 to 7.177 m during the run. There were 13,658 matching returns.
- **Fully blocking cart.** The robot held for 36.06 wall seconds, with 52,415 matching returns. Nav2 terminated the outbound goal with status 6. After the cart was removed, the documented retry on the same ID reached the door and dock with status 4. The independent stationary check recorded zero drift.
- **Scan loss.** The robot was travelling at 0.42 m/s when scan interruption was requested. The last received scan was stamped 21.996 simulated seconds. With the scan still interrupted, every sampled final velocity in the hold was zero, and two independent Fortress poses two wall seconds apart had zero position and heading drift. Restoring the scan allowed the same mission to finish.

The recorded scan samples contain simulation stamps and elapsed wall time; motion samples contain elapsed wall time, independent Gazebo coordinates and final linear/angular commands. The command that evaluates these logs is below. [Machine-readable measurements](verification/phase4b1/measured.json)

```bash
D="ROS2 Simulation/verification/phase4b1/final"
python3 "ROS2 Simulation/phase4b1/check-evidence.py" --clear "$D/clear-repeat.log" --crossing "$D/crossing.log" --cart "$D/cart.log" --block "$D/block-repeat.log" --stale "$D/stale-repeat.log"
```

## Eight-room route regression

All eight obstacle-free round trips passed consecutively on one launch. The verifier checks stopped handoffs, room clearance, successful Nav2 results at loading, door and dock, and the independent Fortress pose at each end. [Complete route log](verification/phase4b1/accept-routes.log)

| Room | Mission | Door m / rad | Dock m / rad |
|---|---|---:|---:|
| 101 | `a3230120040746ae90f00012bc4d25e7` | 0.0584 / 0.0516 | 0.0590 / 0.0350 |
| 102 | `88dedd52871a4e0ca43544d2a3679e83` | 0.0612 / 0.0424 | 0.0582 / 0.0949 |
| 103 | `36716e91047a40faa44723bcd0ff8bba` | 0.0608 / 0.0408 | 0.0582 / 0.0363 |
| 104 | `097f48262b984ed49cb2e1f7f1ef8e78` | 0.0572 / 0.0653 | 0.0600 / 0.0733 |
| 105 | `ea2ca92de90b4ded8a3059aad87220ef` | 0.0562 / 0.0330 | 0.0588 / 0.0227 |
| 106 | `9dc82122166744ababe5ed252eca5412` | 0.0623 / 0.0648 | 0.0608 / 0.0335 |
| 107 | `2134e0a33cc540cd9de846fdfbb26a4a` | 0.0537 / 0.0778 | 0.0591 / 0.0341 |
| 108 | `d6d73fc1b563477ba8fe0bb65136f001` | 0.0594 / 0.0625 | 0.0613 / 0.0464 |

## Hotel and application regression

The authenticated run used separate Worker and guest sessions and a temporary SQLite database. The Worker claimed and loaded Room 108, the guest confirmed collection at the measured door, and the robot docked before Room 102 dispatched. Both deliveries completed. The unrelated Worker was denied assignment and loading. Each guest was denied access to the other stay's mission. The charge and stock audit passed. Reception saw the idle robot with a queued order. [Final hotel audit](verification/phase4b1/web-accept/hotel.log) · [Final mission events](verification/phase4b1/web-accept/bridge.log)

During the final authenticated Room 108 mission `0c009237a8df41ce8fb2b9b0e375954a`, the pedestrian produced 2,022 matching returns. The gate held for 2.70 simulated seconds, and the independent verifier measured a 1.97 wall-second hold and a 0.359 m conservative gap with zero actor contacts. Staff Fleet captured approach, yield and resumed travel in order. The guest collected the order and that robot returned to its verified dock. The queued Room 102 mission `5131c8e17d8e40d7ab7386579ac3994e` then completed. [Browser sequence](verification/phase4b1/web-accept/crossing.gif) · [Gazebo and scan log](verification/phase4b1/web-accept/pedestrian.log) · [Idle Reception Fleet](verification/phase4b1/web-accept/reception-fleet.png) · [Guest handoff](verification/phase4b1/web-accept/room108-handoff.png)

The local hotel was idle and unreserved before its service restart. After restart it reported the verified dock at (−0.88, −0.40, π), 90 measured scan points and fresh telemetry. The saved hotel payload SHA-256 before and after was `2f71a8bb6ef4b313cb0380a55159ad46a0339ad4b9005966c3f961a761db6815`. The original Room 102 orders are both paid: one already completed and the other queued at preflight. The hash covers durable hotel data; transient bridge samples and heartbeat timestamps continue to change. [Preflight](verification/phase4b1/records-before.log) · [Final records](verification/phase4b1/records-after.log) · [Local service](verification/phase4b1/local-service.log)

```bash
python3 - <<'PY'
import hashlib, sqlite3
db = sqlite3.connect('file:.mehmaan/pal.sqlite?mode=ro', uri=True)
payload, = db.execute('SELECT payload FROM pal_state WHERE id=2').fetchone()
print(hashlib.sha256(payload.encode()).hexdigest())
PY
```

| Check | Result |
|---|---|
| Application tests | 196 passed across 16 files. [Output](verification/phase4b1/tests.log) |
| Lint, TypeScript, production build | Passed with Node v22.23.5. [Lint](verification/phase4b1/lint.log) · [Types](verification/phase4b1/typecheck.log) · [Build](verification/phase4b1/build.log) |
| Preview and recorded Room 102 replay | All 24 room labels checked at desktop and mobile sizes. Playback, pause, follow, seeking and docking passed with zero PAL requests or page errors. [Browser log](verification/phase4b1/preview.log) |
| Path change classification | Driven-prefix trimming, jitter, a materially different path and a new goal all gave the expected result. [Output](verification/phase4b1/path-change.log) |
| Tracked diff whitespace | Passed. [Output](verification/phase4b1/diff-check.log) |

## Measurement limits and earlier attempts

The clearance calculation encloses the rectangular robot in a circle, so it gives a conservative gap. Moving-actor bounds come from successful Fortress placement commands, including the segment swept between successive placements. Robot positions and contact responses come from Gazebo independently of Nav2. Beam counts are repeated returns within the actor envelope, never counts of distinct objects. The static-scene clearance is sampled along the logged motion at about 5 Hz of simulation time. Contact instrumentation uses the robot's collision sensors, with wheel/floor contacts as a positive control.

A changing cluster of LiDAR returns can also trigger a brief yield near a fixed corner on an empty route. This detector describes observed motion in the scan; it cannot identify a human. The headless crossing came within a conservative 0.147 m of the pedestrian, below the 0.15 m clearance reporting threshold. The first authenticated crossing measured 0.336 m. A later browser capture measured 0.1498 m with 2,032 matching returns, zero actor contacts and 22,669 floor contacts. That browser process exited with signal 15 at handoff, so its three captured frames establish approach/yield/continuation only. [Captured sequence](verification/phase4b1/web-repeat/crossing.gif) · [Actor and contact evidence](verification/phase4b1/web-repeat/pedestrian.log) The arrival/docking threshold of 0.15 m and 0.16 rad is a separate check.

The first clear run finished without its contact subscriptions attached. The instrumented repeat supplies the clearance and contact evidence. One blocked run reached recovery and stopped safely, but Nav2 rejected the retry while its lifecycle manager was restoring bonds. A preliminary all-room run timed out on Room 102; an earlier pilot lost the Fortress model-pose response during Room 106. These logs remain available. [Blocked attempt](verification/phase4b1/final/block.log) · [Room 102 timeout](verification/phase4b1/final-routes.log) · [Room 106 pose query](verification/phase4b1/routes.log)
