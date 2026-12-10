# Phase 3 verification · Live Room 102 views

The local opt-in website shows the same Room 102 delivery in an interactive staff cutaway and a guest door view. The robot transform comes from the controller’s measured `map → base_link` transform. The bin hinge follows the measured joint angle. PAL supplies the order, confirmed handoffs and verified docking. The 3D pages contain no physics controller.

## Verified delivery

The final production-browser run used order `9247a64f-b9fe-46f4-b2e9-ae5f95d46e03`, mission `84c6ec70e0b346549ec5cce52bd40083` and food robot `robot_1`. The verifier ordered two water bottles through VAANI, confirmed ₹40 on the room bill, switched to Staff, assigned the robot and opened the card’s simulation link. The staff page confirmed loading. The guest page confirmed collection. [Website transitions](verification/phase3/website.log) · [ROS events](verification/phase3/bridge.log) · [Gazebo and browser measurements](verification/phase3/ui.log)

| Capture | Desktop · 1280 × 830 | Mobile · 390 × 844 |
| --- | --- | --- |
| Staff at loading | [Ground-floor cutaway](verification/phase3/staff-desktop.png) | [Staff order and loading action](verification/phase3/staff-mobile.png) |
| Guest at arrival | [Robot at Room 102](verification/phase3/guest-desktop.png) | [Guest collection action](verification/phase3/guest-mobile.png) |

[Live delivery sequence](verification/phase3/delivery.webp) · [Follow camera at handoff](verification/phase3/guest-handoff.png) · [Time-stamped feed samples](verification/phase3/samples.jsonl)

## Measured results

All three Nav2 goals returned status 4 (succeeded). Gazebo's position error was measured against the Phase 1 layout. The rendered errors below compare the browser transform with the independently queried Gazebo model at a stop. Both handoffs showed a measured lid angle of 1.2429 rad.

| Stop | Gazebo position error to goal | Rendered position difference from Gazebo | Rendered heading difference |
| --- | ---: | ---: | ---: |
| Loading pad | 0.05820 m | 0.00156 m | 0.00167 rad |
| Room 102 | 0.06464 m | 0.05069 m | 0.00115 rad |
| Dock | 0.05718 m | Guest tracking ended | Guest tracking ended |

The final Gazebo dock heading error was 0.02929 rad. The browser showed verified docking and switched back to the fixed door camera with no robot in the guest feed. The controller completed at 210.452 simulation seconds. The verifier captured 127 browser frames for the accelerated replay.

A reload while outbound resumed on the same mission at map position (0.5532, 0.0674) m. During a bridge outage on the return leg, the guest view held (5.0599, 3.9268) m and heading −2.7840 rad. Gazebo continued navigating. When the bridge restarted, the site received (3.8113, 1.8855) m on that same mission and subsequently observed the verified dock. A separate outage at loading disabled the load action until telemetry returned. [Browser and Gazebo log](verification/phase3/ui.log)

## Scope, recovery and visual checks

- **Session isolation.** The page and feed resolve the HttpOnly local profile cookie, look up the active session and verify its current role. Guest orders also have to belong to the active stay. Returning a robot pose requires a matching order, assignment, robot, station reservation, controller instance and ROS mission. The verifier checked both an unrelated guest and that session’s staff role using the active order ID and the unfiltered URL. Both received empty order and robot fields. A guest requesting the staff feed received HTTP 403. The staff page returned HTTP 404 to that guest. [Network checks](verification/phase3/access.json)
- **Camera and fallback.** Fixed framing is the default. Both roles can follow their assigned robot or orbit the model. Reduced motion applies measured samples immediately. The guest camera returns to the door on completion, and the scoped feed drops the robot. Transactional loading and collection use the existing PAL action with the current actor and mission. The verifier disabled WebGL in a separate page and checked that the live delivery status still rendered. It monitored worker creation and browser page errors on the delivery page. [Browser verifier](phase3/verify.mjs)
- **Rendered review.** The reference corridor informed the walnut panels, warm sconces, brass trim and patterned runner. The first overview cropped the loading pad and left too much empty space on mobile. The final camera fits projected layout bounds for each screen aspect ratio. The door camera includes the handoff pose, and the plaque keeps dark lettering while its light changes with the order. The open bin, wheels and robot trim can be inspected with Follow robot.
- **Bring-up.** An early software-rendered run reached the room but its desktop capture failed with `page.screenshot: Target page, context or browser has been closed`. Capture now runs sequentially. A subsequent software delivery reached the dock, produced its sequence and passed the status-only fallback. The final visual run used ANGLE with the Intel open-source Mesa Vulkan driver. [Initial failure](verification/phase3/bringup/ui.log) · [Software replay](verification/phase3/software/ui.log)

## Reproduction and regression checks

Verified on Ubuntu 22.04.5 amd64, ROS 2 Humble, Fortress 6.18.0, ros_gz 0.244.27, Nav2 1.1.20, Node 22.23.5 and Next.js 16.3.4. Build and run the three terminals in the [setup README](README.md#phase-3--live-guest-and-staff-views). The two browser verifiers use fresh isolated databases. Run the Phase 2 and Phase 3 verifiers sequentially against the same idle robot, with the manual bridge stopped.

```bash
cd /home/jenil/Mhemaan
export PATH="$HOME/.local/bin:$PATH"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/ROS2 Simulation/.browsers"
unset MEHMAAN_SIMULATION
python3 "ROS2 Simulation/phase3/export-layout.py" --check
npm run test:pal
npm run lint
npm run typecheck
npm run build
node "ROS2 Simulation/verify-room-1002.mjs"

source "ROS2 Simulation/phase2/local-env.bash"
# In another sourced terminal, start the world once
ros2 launch mehmaan_hotel hotel.launch.py
# Back in the verifier terminal
PHASE2_EVIDENCE="$PWD/ROS2 Simulation/verification/phase3/phase2" node "ROS2 Simulation/phase2/verify.mjs"
node "ROS2 Simulation/phase3/verify.mjs"
```

The Phase 2 verifier passed the lost-start-reply, session-isolation, closed-tabs, billing, inventory, bridge restart and docking checks. Room 1002 passed its default browser order through collection. PAL passed all 86 tests. Lint, typecheck, the layout consistency check and the production build passed. [Phase 2](verification/phase3/phase2-regression.log) · [Room 1002](verification/phase3/default.log) · [PAL](verification/phase3/pal.log) · [Lint](verification/phase3/lint.log) · [Typecheck](verification/phase3/typecheck.log) · [Build](verification/phase3/build.log)

## File changes

**Inside ROS2 Simulation**

- `phase3/Simulation.tsx`, `simulation.module.css`, `renderer.ts` and `hotel.ts` implement the two page compositions, camera and rendering lifecycle, cutaway architecture, lighting, robot and interactive status controls.
- `phase3/types.ts` and `feed.ts` define and authorize the scoped snapshot. `phase3/export-layout.py` and its bundled `layout.json` reuse the Phase 1 floor, wall, fixture and goal coordinates. Interior dressing is local to the renderer.
- `ws/src/mehmaan_hotel/scripts/mission_controller.py` exposes the fresh map pose alongside the existing measured lid feedback. `phase2/server.ts` validates the optional pose and filters telemetry by the active reservation. `phase2/DeliveryDesk.tsx` links each existing delivery card to its role-specific page.
- `phase3/verify.mjs`, `README.md`, this report and `verification/phase3/` contain the repeatable checks, setup, captured network evidence, screenshots, animation and logs.

**Outside ROS2 Simulation**, this phase added `app/simulation/[role]/page.tsx` for server-checked page routing and `app/api/simulation/[role]/route.ts` for the private, uncached same-origin feed. It added one conditional **Simulation** link in `front-desk/FrontDesk.tsx` for the opt-in ROS dashboard. Other tracked modifications visible in the checkout predate Phase 3. No applicable AGENTS.md was present.

The web representation is a one-floor cutaway driven by sampled, map-localized ROS telemetry. It can lag the physical simulation by a poll and interpolation interval. Independently sampled Gazebo model poses serve as verification measurements. This phase covers one room, one robot and local demo sessions. Mobile checks used Chromium viewport emulation on Ubuntu.
