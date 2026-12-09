# Mehmaan after Phase 3

**Planning handoff · 7 December 2026.** Work in `/home/jenil/Mhemaan` on the user's machine. The local base commit is `1b149be` (“email feature”). The integrated implementation lives in the working tree, including untracked simulation files. A fresh GitHub checkout alone does not reproduce this state. Inspect `git status -sb` before editing and preserve existing changes. The user has deferred pushing and deployment. No Phase 4 scope has been approved.

## What the system does

Mehmaan is a multilingual hotel front desk built with Next.js, React and TypeScript. Guests can speak or type to VAANI, order from inventory, choose payment and view their room bill. Reception uses MAYA and the room directory for room allocation, check-in, invitations, billing and checkout. Workers sign in separately, claim requests, flag missing items and prepare deliveries. The hotel supports ordinary bookings and orders for rooms beyond the simulated floor.

In hotel mode, Reception creates a stay and issues a one-time guest invitation. The guest session belongs to a room **and a stay ID**. Checkout ends access, and a subsequent guest in the same room gets a new stay. Worker authority follows the account that claimed the request. The local app uses SQLite, normally `.mehmaan/pal.sqlite`. The general web app also supports PostgreSQL. The current ROS bridge requires local SQLite and loopback access. A separate login-free website demo uses browser-scoped data.

## Where Phase 3 ended and what changed afterward

| Milestone | Delivered |
| --- | --- |
| Phase 0 | Ubuntu and ROS environment, Fortress smoke world, differential-drive robot and bridged motion check. |
| Phase 1 | One navigable ground-floor route with charging dock, reception loading bay, corridor turn and recessed Room 102 stop. Added lidar, wheel odometry, motorized lid, map localization, Nav2 and explicit mission confirmations. |
| Phase 2 | A loopback bridge associated a website order with a physical simulation mission. Initial integration used an isolated demo session. |
| Phase 3 | Three.js guest and staff views rendered measured robot poses and lid angles, with role-scoped delivery feeds and confirmation controls. |
| After Phase 3 | Merged the local flow with the team's authenticated hotel and email-feature baseline. Reused room allocation, guest invites, Worker claims, stock and billing. Added one-command integrated startup. Replaced the old browser fleet throughout the dashboards with the new scene. Added independent delivery playback. |

The old Robot 2 card, MuJoCo WebAssembly dependency, corridor and robot XML assets, physics worker, browser fleet controller and viewport components were removed. Old clients cannot register robots or submit browser telemetry. A Worker can still resolve an interrupted assignment saved by an earlier checkout. Historical reports describing the previous fleet record past test runs.

## Two ways to use the new scene

- **Live** — Reception and Worker Fleet screens embed the current ROS scene. The signed-in Room 102 guest can follow their own delivery. Between deliveries the hotel can show a verified dock pose. Staff can also observe an unreserved mission issued directly through ROS. Selected order feeds enforce mission and session ownership.
- **Recorded** — Anyone can open `/simulation/preview` without login, ROS or an order. Play, pause, seek and follow the robot through an actual recorded Gazebo trip. It uses the same hotel geometry and renderer as the live view. Playback sends no PAL order writes or ROS commands. This is the independent surface for developing the unfinished scene.

**Only Room 102 currently has a live delivery route.** An order for another room can still be created, claimed and billed. Its room number does not imply navigation support. The user's “30% complete” describes the project informally and is not a measured coverage figure.

## How a live delivery works

1. Reception checks in Room 102. The guest signs in, orders and resolves any pending payment choice.
2. A Worker claims the request, then explicitly assigns the food robot (`robot_1`). The server reserves the single station and associates the order with a server-generated mission ID. Placing an order alone does not start Gazebo motion.
3. The Python bridge reads the ROS controller snapshot and exchanges authenticated ticks with the local PAL API. The server checks the reservation, mission, controller instance and freshness. Nav2 drives the robot. Closing the Worker browser leaves the controller running.
4. At loading, the robot must stop and open its lid. The claiming Worker confirms loading. Lid closure precedes departure. At Room 102 the robot stops and opens the bin. The current guest confirms collection. It closes the lid and returns. The dock check releases the reservation and completes the order.
5. Wrong-role, wrong-stay, stale-mission and early confirmations are rejected. A bridge outage freezes verified progress. After a controller restart or mission mismatch, the reservation can require local reconciliation. Preserve the database and logs for an interrupted run.

The controller phases are **DOCKED → WAITING_FOR_LOAD → NAVIGATING_TO_ROOM → WAITING_FOR_COLLECTION → RETURNING_TO_DOCK → DOCKED**. The web layer exposes finer steps for loading, lid movement and recovery. The browser displays measurements. It cannot authoritatively mark a robot as having arrived.

## Geometry and navigation

The layout's Gazebo world and ROS map use metres, radians and counterclockwise yaw from +x. +x heads away from reception. The Three.js renderer maps planar coordinates to `(x, height, -y)`. Target poses are dock `(-0.88, -0.40, π)`, loading `(0.12, 0.04, 0)` and Room 102 `(5.42, 4.10, 0)`. The map resolution is 0.05 m. The mission accepts up to 0.15 m position error and 0.16 rad heading error, with a 0.5 s settled stop. The linear and angular stop thresholds are 0.025 m/s and 0.05 rad/s.

The active localizer predicts from wheel odometry, matches lidar returns to the map and publishes the map-to-odom transform. The controller uses ROS simulation time, Nav2 results, localized pose, wheel speed and measured lid angle. Gazebo ground truth served as an independent verifier in Phase 1. See [Phase 1 measurements and failed localization trials](VERIFICATION-PHASE1.md).

## Implementation map for the next agent

| Responsibility | Starting files relative to the repository root |
| --- | --- |
| Startup and environment | `package.json` script `dev:hotel`, `ROS2 Simulation/start-hotel.bash`, `phase2/ros-env.bash` inside the simulation folder |
| Website orders, identity and stays | `app/api/pal/route.ts`, `lib/pal/access.ts`, `hotel-access.ts` and `database.ts` in the same library, `lib/operations.ts`, `lib/billing.ts` |
| Worker claims and dispatch | `lib/worker-requests.ts`, `lib/pal/worker-fleet.ts`, `front-desk/WorkerDashboard.tsx`, `front-desk/WorkerDeliveryControls.tsx` |
| ROS mission and transport | Under `ROS2 Simulation`, see `phase2/profile.ts`, `phase2/server.ts`, `phase2/bridge.py`, and `ws/src/mehmaan_hotel/scripts/` |
| World, navigation and coordinate source | Under `ws/src/mehmaan_hotel/` inside the simulation folder, see `config/layout.yaml`, `config/nav2.yaml`, `launch/scene.py` and `launch/hotel.launch.py` |
| 3D and replay | Under `ROS2 Simulation/phase3/`, see `export-layout.py`, `layout.json`, `hotel.ts`, `renderer.ts`, `feed.ts`, `Simulation.tsx`, `GroundFloorPreview.tsx` and `delivery-replay.json` |
| Website entry points | `front-desk/FrontDesk.tsx`, `app/simulation/[role]/page.tsx`, `app/api/simulation/[role]/route.ts`, `app/simulation/preview/page.tsx` |

## Run and verify

The verified machine runs Ubuntu 22.04.5 amd64, ROS 2 Humble, Gazebo Fortress 6.18.0, ros_gz 0.244.27 and Nav2 1.1.20. Use Node 22.18 or newer. The local integrated service was active on port 3000 at handoff. Check it before starting another copy.

```bash
cd /home/jenil/Mhemaan
export PATH="$HOME/.local/bin:$PATH"
systemctl --user is-active mehmaan-hotel-local
# For a fresh launch with the Phase 1 workspace already built:
npm run dev:hotel
```

The launcher starts the website, headless Gazebo, Nav2, controller and bridge. Local transport uses ROS domain 95. On this machine the fallback Worker username is `worker`. If needed, local credential files are in `~/.config/mehmaan-local/`. Keep passwords, bridge tokens and guest codes out of reports. The [setup README](README.md) documents the workspace build and direct terminal mission commands.

| Post-Phase-3 verification | Result |
| --- | --- |
| Authenticated delivery in isolated test data | Order `8e47df5f42dd4d0ea0f36305fce801fc`, mission `461a82eff0fc406f911c0f65ad173a49`. Reached Room 102, accepted guest collection, returned to dock and retained one charge. Cross-stay and early handoff attempts were rejected. [Mission log](verification/post-phase3/hotel-mission.log) |
| Live browser and independent preview | Reception saw the docked robot at approximately `(-0.88, -0.40, π)`. Verified live/replay switching, recorded motion, pause, seek, follow camera and zero PAL writes during playback. Old WASM URL returned 404 and no browser physics worker started. [Browser log](verification/post-phase3/browser.log) |
| Web regression checks | 195 tests passed across 15 files. Lint, TypeScript and production build passed. PAL browser verification covered guest orders, billing and playback. The Worker browser check covered claims, invitations, room switching and checkout with a mock email provider. |

## Guidance for phase planning

A scene-only phase can extend the hotel architecture and cameras using the independent preview. When geometry changes, update the canonical layout and regenerate the web layout. A recording depicts its original route and geometry, so capture a new one when those change materially.

A future delivery-route phase should choose a specific destination, define its collision-free path and target pose, then verify headless navigation, stopped handoffs, obstacle recovery and docking before enabling that destination in the order workflow. The existing Room 102 route is the regression baseline. Multi-robot scheduling, additional floors, elevator behavior and remote ROS hosting remain future design decisions. A web deployment alone does not run Gazebo or Nav2.
