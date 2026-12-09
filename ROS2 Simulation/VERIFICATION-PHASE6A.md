# Phase 6A fleet rehearsal

## Fleet and lift inspection

The running local service starts three Fortress servers, three Nav2 stacks and three website bridges. Each robot has its own copy of a floor and its own floor-local map. These are the configured docks in metres and radians, with heading measured counterclockwise from +X.

| Robot | Orders accepted | World / rooms served | Home dock (x, y, yaw) |
|---|---|---|---|
| robot_1 | Food and amenities | hotel_ground · 101–108 | −0.88, −0.40, π |
| robot_2 | Food and amenities | hotel_floor_2 · 201–208 | −4.56, 6.80, 0 |
| robot_3 | Food and amenities | hotel_floor_3 · 301–308 | −4.56, 6.80, 0 |

All three originally reported ready and docked. The upper-floor docks have the same coordinates in separate worlds. The local service uses ROS domains 95–97. The room-to-robot mapping in [routes.ts](phase4b/routes.ts) dispatches by floor. The isolated rehearsal uses domains 71–73 and separate transport partitions.

| Requested capability | Result |
|---|---|
| Two dedicated food robots and two dedicated amenities robots | **Fail.** Three mixed-use robots ran. Type-specific dispatch and a fourth robot are missing. |
| Room 206 food delivery using the lift | **Fail for lift travel.** Robot 2 starts on Room 206’s floor. |
| Room 308 amenities delivery using the lift | **Fail for lift travel.** Robot 3 starts on Room 308’s floor. |
| Lift contention and waiting outside | **Fail.** No shared car, landing reservation, boarding, exit or return events exist. |

The preview’s lift landing is architectural geometry. The Gazebo launch instantiates only one floor per world and the mission controller rejects rooms outside its configured map. No robot can travel continuously from one floor to another. Verifying that trip requires connected floor physics, a moving car, reservation and door interlocks, and navigation that retains robot and mission identity across landings. Switching browser floors only selects another robot. During the rehearsal the staff camera switched to Robot 2 at its actual upstairs departure.

The checkout has one simulation README with sections for 4D, 5A and 5B. Separate verification reports for those phases were absent. The preceding stand-alone fleet report is [Phase 4C](VERIFICATION-PHASE4C.md).

## Reproduction

From the checkout root, with the existing production build, ROS workspace and local Playwright Chromium installed:

```bash
bash "ROS2 Simulation/phase6a/run.bash"
```

The verifier creates private stays, credentials and an empty fixture database. The three guests order and pay using the menu and demo payment UI. The Worker claims each request and confirms the loaded bin through the UI. Collection uses the authenticated guest simulation page. Account and stay provisioning use the hotel API. The ground floor runs the repeatable crossing scenario with ambient extras off. The upper floors use standard ambient traffic. The main hotel continues running alongside the fixture.

## Uninterrupted authenticated run

**Pass for three concurrent floor-local deliveries, authorized handoffs and accounting.** Room 108 ordered a paneer sandwich (₹110). While Robot 1 was outbound, Room 206 ordered coffee (₹90) and Room 308 ordered a toothbrush (₹25). All three robots moved concurrently. The Worker claimed and loaded each order. Each guest collected their own order, both other guests were denied access, and the hotel recorded one paid demo charge and one inventory deduction of one unit per order.

| Room | Mission ID | Door error (m / rad) | Dock error (m / rad) | Delivery on its own floor |
|---|---|---|---|---|
| 108 | `07353d7f979e457586bbe3a24ce1c53a` | 0.0617 / 0.0420 | 0.0626 / 0.0064 | Pass |
| 206 | `348a2affe3a84f0d85da6907fd74351b` | 0.0582 / 0.0098 | 0.0234 / 0.0238 | Pass |
| 308 | `d844b1a8ed8247e289fe2097eb7412c7` | 0.0650 / 0.0504 | 0.0198 / 0.0227 | Pass |

Errors use observed Fortress world poses at controller verification, with acceptance thresholds of 0.15 m and 0.16 rad. Across 18 robot contact sensors, the three floors recorded 160,700, 190,704 and 184,729 messages respectively. All reported contact pairs involved the floor. World-frame vertical movement stayed under 7 mm on each floor. The lift event count was zero.

**Pass for the continuous Room 108 LiDAR yield.** At ground-floor simulation time 56.064 s, Fortress measured the pedestrian entering at (8.00, 6.05) m. The pedestrian reached the corridor centre at 57.180 s and the far side at 59.876 s. The scan observer counted 1,169 returns in the actor bounds. The robot held stationary for 2.968 wall seconds, with a conservative clearance lower bound of 0.489 m. The final stop release was at 61.700 simulation seconds. By 65.768 s the same outbound robot had passed the crossing at (8.665, 6.661) m, following its Nav2 path. [Crossing log](verification/phase6a/run.8kYx4N/crossing.log) · [Gazebo measurements and stop events](verification/phase6a/run.8kYx4N/measurements.json)

| Median simulated seconds per wall second | Robot 1 | Robot 2 | Robot 3 |
|---|---:|---:|---:|
| All docked, 32 sample windows | 0.613 | 0.734 | 0.714 |
| All moving, 3 sample windows | 0.436 | 0.766 | 0.643 |

The concurrent sample includes only non-overlapping windows of at least one wall second in which **every** robot moved more than 4 cm during navigation. These figures describe this machine running both the normal hotel and the instrumented rehearsal. Three moving windows are a short sample.

**Staff camera and playback.** Follow mode now resumes after fresh telemetry returns. The verifier interrupted the staff feed, observed the pose disappear, and observed the camera reacquire the robot. The delivery status uses “delivery robot” for both food and amenities. The exterior preview and Room 102 recorded playback passed. The 13.25-second clip combines sampled staff frames and a time-aligned diagram of measured Gazebo positions. [Watch the clip](verification/phase6a/run.8kYx4N/rehearsal.webm) · [Authenticated UI log](verification/phase6a/run.8kYx4N/ui.log) · [Nav2 and handoff events](verification/phase6a/run.8kYx4N/mission-events.ndjson)

**Data and software checks.** The rehearsal used a temporary SQLite database on loopback port 3046. Read-only SHA-256 checks of both original `pal_state` payloads matched before and after (row 1 `801f64ad958657b9af2175ac705f8f15492087d4f39d49359c589bebd5a1a042`, row 2 `bdf106c2466f045bf9d077a4d53e5d570a67f6cb903ad1f0d8a561d6677a6527`). The normal service continued publishing live telemetry. Eight focused coordination, billing and dispatch tests passed, along with lint, typecheck, the production build and `git diff --check`.

The first browser runner was interrupted and subsequently reconnected to its original fixture. All acceptance numbers above come from a fresh uninterrupted run with its own three missions. Runtime changes are confined to `phase3/Simulation.tsx` and `phase4b/live-viewer.ts` inside the simulation folder. Rehearsal tools are under `phase6a/` and the evidence is under `verification/phase6a/`.
