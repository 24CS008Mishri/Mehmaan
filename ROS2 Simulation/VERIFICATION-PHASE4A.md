# Phase 4A · Three-floor hotel preview

Open [the hotel preview](http://127.0.0.1:3000/simulation/preview). Select **Exterior**, **Ground floor**, **First floor** or **Second floor** to inspect the model. Drag to orbit, scroll or pinch to zoom, and use **Reset view** to restore the selected camera. **Room 102 replay** opens the existing measured delivery recording with its play, seek and follow controls.

The three floor cutaways contain 24 furnished rooms. The ground floor has Rooms 101–108, the first has 201–208, and the second has 301–308. Each room has its own footprint, partitions, furniture and room number anchored to the model. Each floor has a continuous 1.80 m guest corridor ending at the service-lift landing. On the ground floor, a cross passage connects this corridor to the original reception wing and the Room 102 handoff recess. The exterior shows the pool, sun terrace, entrance arcade, balconies and planted rooftop pergola.

The lift and additional rooms are architectural previews. The live controller serves only Room 102. Room 102 replay now draws the recorded Gazebo pose and lid angle on the same eight-room ground-floor model. Switching from the ground floor to replay keeps the current orbit and zoom. Follow robot provides a close-up and Overview restores the previous camera.

## Browser verification

Chromium checked the exact eight room numbers and the service-lift label on **each floor** at 1440 × 920 and 390 × 844. It checked that every label was visible, inside the canvas bounds and clear of its neighbors in the default cutaway. Visual inspection confirmed separate furnished rooms on both sides of the corridor and a visible pool and terrace in the exterior screenshot. The browser also played the Room 102 recording, observed changing robot coordinates, paused, followed the robot, sought to the dock and returned to a floor cutaway. It recorded zero PAL requests and zero page errors.

To repeat the browser checks and regenerate the screenshots on this machine, start the local hotel and run from the repository root:

```bash
export PATH="$HOME/.local/bin:$PATH"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/ROS2 Simulation/.browsers"
node "ROS2 Simulation/phase4a/verify-preview.mjs"
```

[Exterior](verification/phase4a/exterior.png) · [Ground floor](verification/phase4a/ground.png) · [First floor](verification/phase4a/first.png) · [Second floor](verification/phase4a/second.png) · [Room 102 replay at collection](verification/phase4a/replay-room102.png) · [Mobile](verification/phase4a/mobile.png) · [Browser results](verification/phase4a/preview.log)

## Authenticated Room 102 regression

After the expansion, an isolated production app on port 3031 and ROS domain 97 completed mission `29ffb61260a84ccc907dcd12e9a36e3b` for a paid test order. The Worker claimed, assigned and loaded it through the UI. The Room 102 guest confirmed collection. Nav2 succeeded at each target. Position and heading errors were **0.06325 m / 0.05301 rad** at the room and **0.05891 m / 0.00062 rad** at the dock. Reception showed the claim, ready and busy reasons and rendered the docked robot before and after dispatch while the second order remained queued. Each isolated order retained one paid charge and one two-bottle stock deduction. The original hotel payload matched the previously recorded hash before and after this run. [Expanded-hotel mission log](verification/phase4a/expanded-delivery.log)

### Earlier Phase 4A baseline

The test used a separate SQLite database, an app on loopback port 3031, ROS domain 97, Gazebo partition `mehmaan-phase4a` and separate authenticated Reception, Worker and Guest browser contexts. It created a test stay and two paid orders of two water bottles, then exercised the actual UI.

| Check | Observed result |
| --- | --- |
| Reception → Orders | Both rows showed **Needs Worker claim**. After the Worker claimed the requests, Reception showed **Ready for assignment**. Dispatching the first made the second show **Robot busy with another delivery.** |
| Reception → Fleet before assignment | With a queued order selected, the rendered dock pose was (−0.8800, −0.4000, 3.1416). Coordinates are map x/y in metres followed by yaw in radians. |
| Worker → Request Queue → Claim request → Prepare & Load | The Worker assigned the food robot, opened the Room 102 simulation and clicked **Confirm bin loaded** after the controller verified the loading pose and opened the lid. |
| Guest → My Fleet → Watch delivery | The Room 102 guest clicked **Confirm items collected**. The controller closed the lid, returned and verified docking. The guest UI showed **Docking verified**. |
| Reception → Fleet after delivery | The selected second order was still queued. Fleet rendered the unreserved robot at (−0.8228, −0.3848, 3.1079). |
| Billing and stock | The two fixture orders retained one paid charge and one stock deduction of two bottles each. |

Mission `f276d3e377a34db4bf603e6714ab4fff` returned Nav2 success for all three targets. The controller measured the following errors against the target poses. Its acceptance thresholds are 0.15 m and 0.16 rad. [Browser and ROS evidence](verification/phase4a/delivery.log)

| Target | Position error (m) | Heading error (rad) |
| --- | ---: | ---: |
| Loading | 0.05766 | 0.02809 |
| Room 102 | 0.05651 | 0.00198 |
| Dock | 0.05919 | 0.03373 |

The local hotel's original paid order `34672e60` was already complete at the start of this phase. Order `29a8f903` was queued. Read-only SQLite inspection confirmed the same two orders and states afterward. The original hotel's serialized PAL payload had identical SHA-256 before testing and after local startup (`2f71a8bb6ef4b313cb0380a55159ad46a0339ad4b9005966c3f961a761db6815`). The local station was docked with an empty reservation before startup.

## Files and checks

The preview page in `app/simulation/preview/page.tsx` now mounts `phase4a/HotelPreview.tsx`. In the same simulation subfolder, `building.ts` assembles the architecture, `viewer.ts` manages the camera, drawing and disposal, and `preview.module.css` styles the standalone page. This phase also updates the simulation README and adds this report and the evidence under `verification/phase4a/`.

From the repository root, `npx vitest run` passed all 195 tests. `npm run lint`, `npm run typecheck`, `npm run build` and `git diff --check` passed. For a fresh integrated local launch, use `npm run dev:hotel` with the repository's Node version on PATH. The local hotel on port 3000 uses the existing database. The test instances on port 3031 and ROS domain 97 were stopped after verification.
