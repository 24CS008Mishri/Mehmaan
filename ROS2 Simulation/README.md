# Mehmaan ROS 2 simulation

Start the web app and open [Hotel preview](http://localhost:3000/simulation/preview) to explore the building and play **Room 102 replay**. The replay uses a recorded Gazebo run and requires only the web app. [Web setup for Windows, Linux, and Docker](../README.md#running-it)

The live fleet runs on Ubuntu 22.04 with ROS 2 Humble and Gazebo Fortress. Each robot has its own floor, dock, loading bay, LiDAR, localization, and Nav2 controller.

| Robot | Floor | Supported rooms |
| --- | --- | --- |
| Robot 1 | Ground | 101–108 |
| Robot 2 | First | 201–208 |
| Robot 3 | Second | 301–308 |

The lift landings are part of the architectural model. Each robot stays on its own floor. [Fleet rehearsal and lift findings](VERIFICATION-PHASE6A.md)

## Run the authenticated hotel

Install the [Ubuntu packages](#install-on-ubuntu-2204) and use Node.js 22.18 or newer. From the repository root, build the ROS workspace on first setup and after changes to its packages.

```bash
export PATH="$HOME/.local/bin:$PATH"
source /opt/ros/humble/setup.bash
(cd "ROS2 Simulation/ws" && colcon build --symlink-install --packages-select mehmaan_phase0 mehmaan_hotel)
npm ci
npm run dev:hotel
```

The launcher starts Next.js and three sets of headless Gazebo, Nav2, mission controller, and website bridge processes. Use Ctrl+C to stop them after active deliveries finish.

Open the hotel on loopback at port 3000. Set `PORT` to change the web and bridge port together. The launcher uses SQLite at `.mehmaan/pal.sqlite` by default, or the file specified by `PAL_DB_PATH`. Leave `PAL_DATABASE_URL` empty for this launch. It uses the configured Reception and Worker credentials, or generates private passwords in `${XDG_CONFIG_HOME:-$HOME/.config}/mehmaan-local/` when the corresponding settings are blank. The files are `reception-password.txt` and `worker-password.txt`. The fallback Worker username is `worker`. [Open the local hotel](http://127.0.0.1:3000/login)

1. As **Reception**, use **Rooms** to check a guest into a supported room and issue a one-time code or QR. Use a separate browser profile for each role when testing on one machine. Reception can see the destination, claim status, and dispatch blocker under **Orders**.
2. As the **Guest** in that room, place an order and choose how to pay. Open **My Fleet** or **Simulation** to follow it.
3. As a **Worker**, claim the order in **Request Queue**. Eligible food and amenity orders go automatically to the robot for that room. If it is busy, the order waits for verified docking. Open the room simulation in **Prepare & Load**. Once the robot has stopped and opened its bin, choose **Confirm bin loaded**.
4. At the door, the checked-in guest chooses **Confirm items collected**. The delivery completes after Nav2 returns the robot to its dock. Reception can watch from **Simulation**.

In Reception → Fleet → Live simulation, select a robot to see its floor, measured pose, delivery progress and LiDAR. A guest follows their assigned mission in My Fleet. The Worker sees their own claimed orders.

The room directory refreshes from the bridge as controllers connect or report a changed route list. After 3.5 seconds without a report, Reception pauses new check-ins for that floor until the controller reconnects. Occupied rooms stay accessible for checkout. When ROS 2 mode is disabled, the room directory uses the hotel layout files.

For floor isolation, measured route results and repeatable checks, see [Phase 4C verification](VERIFICATION-PHASE4C.md).

### Phase 5B hotel activity

In **Reception → Fleet**, select a floor to watch its corridor guest and porter. Their positions come from Gazebo. The robot senses their collision geometry with its own LiDAR. Each floor has independent traffic. The integrated launch defaults to `MEHMAAN_ACTIVITY=standard`. Use `MEHMAAN_ACTIVITY=quiet npm run dev:hotel` for just the corridor guest, or `MEHMAAN_ACTIVITY=off npm run dev:hotel` for repeatable clear-route tests. The standalone smoke and replay work independently of live traffic.

The architectural preview shows ambient lobby, restaurant, suite and pool activity. In live Fleet, the kitchen responds to claimed food orders, and the loading and collection animations follow the authorized mission stages. The checkout’s existing Worker and Guest controls perform both confirmations.

### Phase 5A hotel and cameras

Open [Hotel preview](http://127.0.0.1:3000/simulation/preview). **Exterior → Pool terrace** frames the arcade and pool. On **Ground floor**, choose **Reception** or **Saffron Court**. **Reset view** restores the architectural cutaway. In **Room 102 replay** or a live delivery, **Robot POV** uses the robot's pose and heading. The live robot display uses the reported delivery destination and shows battery charge when it is available to the viewer.

Saffron Court, its chef's pass and the amenity counter share a furnishing plan between Fortress and Three.js. Edit [pavilion.json](ws/src/mehmaan_hotel/config/pavilion.json) for placements in floor-local metres. The restaurant and pool are architectural spaces outside the verified delivery routes. The browser composes the three floors into one building. Fortress runs each robot on its dedicated floor. [Materials and coachwork](ws/src/mehmaan_hotel/config/materials)

### Phase 4D floor queues and recovery

Reception → Fleet → Live simulation shows a queue and active delivery for each floor. The oldest eligible order on that floor gets the next reservation. Orders keep their arrival time while waiting for payment, a Worker claim, stock resolution or a verified robot. A Worker loads at the stopped robot's open bin. The next reservation waits for verified docking. Pending orders and reservations are stored with the hotel in SQLite.

Each simulated battery discharges with measured wheel motion, recharges at a verified stationary dock, and permits a new trip at 25% charge. At 5% a moving mission stops for service. A simulator restart initializes the simulated pack again. Hardware battery telemetry would need a physical driver.

Nav2 failures retry the same leg at most twice, five simulation seconds after each failure. For persistent blockage, clear the corridor and use the local mission service with the current mission ID. For Robot 2, for example, source `phase2/ros-env.bash` from this directory, set `ROS_DOMAIN_ID=96`, then run the command below.

```bash
ros2 service call /robot_2/hotel/mission mehmaan_hotel/srv/Mission "{command: retry, mission_id: MISSION_ID}"
```

Robots 1 and 3 use domains 95 and 97. A simulated critical pack can be replaced with the same service using `service_battery` while halted with the lid closed, followed by `retry`. An interrupted handoff holds that floor's reservation. After a verified return or controller reboot at the dock, the claiming Worker can inspect the bin in the order's simulation view and requeue undelivered items. If the guest already confirmed collection, the Worker verifies that handoff instead. Recovery preserves the original order, charge and inventory reservation.

To repeat the six-order concurrent test, follow the isolated three-robot launch in [Phase 4C verification](VERIFICATION-PHASE4C.md), build the app, set `PLAYWRIGHT_BROWSERS_PATH="$PWD/ROS2 Simulation/.browsers"` in the repo root, then run `node "ROS2 Simulation/phase4c/verify-hotel.mjs" --queues`. The verifier creates a private hotel database. Run `npx vitest run "ROS2 Simulation/phase4d/coordination.test.ts"` for the independent restart, low-charge and retry cases.

### Phase 4B layout and route verification

The ground-floor layout specifies each room's numbered bay, door, handoff, recess width and required centre-to-door clearance. It also supplies the dock, loading pad, obstacles and corridor slabs for Fortress and the occupancy map. Coordinates are metres in the Gazebo world and ROS `map` frame. Yaw is in radians counterclockwise from +X. Three.js displays `(x, height, -y)` with rotation about +Y. The delivery controller uses lidar-to-map matching and wheel odometry. The hotel enables destinations from an explicit verified list. [Editable layout](ws/src/mehmaan_hotel/config/ground-floor.json) · [Verified routes](phase4b/routes.ts)

The original Room 102 trip still turns into the east-facing recess. Traffic to the new gallery continues north past this turn. The standalone preview has eight rooms per floor, the service-lift landings, pool and terrace. **Room 102 replay** shares the ground-floor canvas and uses the original recorded poses and lid angles. [Open preview](http://127.0.0.1:3000/simulation/preview)

Use these commands from the repository root for an isolated headless run. Export the same environment in both shells. In the first shell, build and launch.

```bash
export PATH="$HOME/.local/bin:$PATH"
source /opt/ros/humble/setup.bash
(cd "ROS2 Simulation/ws" && colcon build --symlink-install --packages-up-to mehmaan_phase0 mehmaan_hotel)
source "ROS2 Simulation/ws/install/setup.bash"
export ROS_LOCALHOST_ONLY=1 ROS_DOMAIN_ID=98 IGN_PARTITION=mehmaan-4b IGN_IP=127.0.0.1
ros2 launch mehmaan_hotel hotel.launch.py
```

For the Fortress GUI, append `gui:=true` to the launch command. In the second shell, either drive a specific mission with the service or run the automated checks from a verified idle dock.

```bash
ros2 service call /hotel/mission mehmaan_hotel/srv/Mission "{command: start/108}"
# Use the returned mission_id at the loading bay and then at the room.
ros2 service call /hotel/mission mehmaan_hotel/srv/Mission "{command: load, mission_id: MISSION_ID}"
ros2 service call /hotel/mission mehmaan_hotel/srv/Mission "{command: collect, mission_id: MISSION_ID}"
# After clearing an obstruction on a failed leg:
ros2 service call /hotel/mission mehmaan_hotel/srv/Mission "{command: retry, mission_id: MISSION_ID}"
```

```bash
python3 -u "ROS2 Simulation/phase4b/verify-routes.py" 101 102 103 104 105 106 107 108 --block-room 103
npm run build
export PLAYWRIGHT_BROWSERS_PATH="$PWD/ROS2 Simulation/.browsers"
node "ROS2 Simulation/phase4b/verify-hotel.mjs"
```

The browser verifier starts its own production app on port 3031, generates private credentials, and creates a fresh temporary SQLite database with three separate stays. It uses the isolated ROS launch. The physical route verifier directly queries the Fortress model at every door and dock. [Phase 4B measurements and evidence](VERIFICATION-PHASE4B.md)

## Install on Ubuntu 22.04

```bash
cd "ROS2 Simulation"
./check-environment.sh
./install-ubuntu-22.04.sh
./check-environment.sh
```

Run the installer in a local terminal so sudo can prompt securely. It enables Ubuntu Universe, installs the official Jammy `ros2-apt-source` package, updates the installed systemd and udev dependencies, and installs the following packages.

| Package | Purpose |
| --- | --- |
| `ros-humble-ros-base` | ROS 2 Humble runtime and CLI |
| `ros-humble-ros-gz` | Humble’s Gazebo Fortress integration, simulator libraries, and bridge |
| `ros-humble-navigation2`, `ros-humble-nav2-bringup` | Nav2 planning and control for Phase 1 |
| `python3-rosdep`, `python3-colcon-common-extensions` | Dependency checking and workspace build |
| `mesa-utils` | OpenGL renderer diagnostics |

The installer initializes rosdep once and updates its Humble index as the local user. [ROS 2 Humble Ubuntu instructions](https://github.com/ros2/ros2_documentation/blob/humble/source/Installation/Ubuntu-Install-Debs.rst) · [Gazebo and ROS compatibility](https://gazebosim.org/docs/fortress/ros_installation/) · [Nav2 Humble binary installation](https://github.com/ros-navigation/navigation2/tree/humble#install)

## Build and verify Phase 0

Start from `ROS2 Simulation` and use Bash.

```bash
set -o pipefail
source /opt/ros/humble/setup.bash
(cd ws && rosdep check --from-paths src --ignore-src && colcon build --packages-select mehmaan_phase0)
./verify-headless.sh 2>&1 | tee verification/headless.log
./verify-gui.sh 2>&1 | tee verification/gui.log
```

The headless check unsets the display variables for `ign gazebo -s -r -v 4`. It starts the bridge on a per-run Ignition Transport partition and local-only ROS domain 80. Set `PHASE0_ROS_DOMAIN_ID` if another local test uses that ROS domain. It publishes a forward Twist for three seconds and sends a zero Twist to stop. It checks for at least 0.2 m forward displacement independently in the Gazebo model pose and in fresh bridged ROS odometry. It shuts down both child processes on exit.

Fortress uses the `ign` CLI and `ignition.msgs.*` message names. These are the one-way bridge mappings. [Fortress ROS bridge guide](https://gazebosim.org/docs/fortress/ros2_integration/) · [Fortress model pose CLI](https://gazebosim.org/api/gazebo/6/model_command.html)

```bash
ros2 run ros_gz_bridge parameter_bridge \
  '/phase0/cmd_vel@geometry_msgs/msg/Twist]ignition.msgs.Twist' \
  '/phase0/odom@nav_msgs/msg/Odometry[ignition.msgs.Odometry'
```

Run the GUI check from the logged-in desktop. It starts a separate Gazebo GUI and reports both `glxinfo -B` and the Ogre renderer. A timed GUI shutdown shows exit 124. If the hardware launch fails, try `LIBGL_ALWAYS_SOFTWARE=1 ./verify-gui.sh` and record the resulting renderer separately.

## Website demo checks

From the repository root, use Node.js 22.18 or newer as specified by the project README.

```bash
npm ci
npm run test:pal
npm run lint
npm run typecheck
NEXT_TELEMETRY_DISABLED=1 npm run build
export PLAYWRIGHT_BROWSERS_PATH="$PWD/ROS2 Simulation/.browsers"
node node_modules/playwright-core/cli.js install chromium --only-shell
npm run verify:pal
```

The browser check uses a temporary SQLite database and tests the Room 102 guest and staff workflows, billing, and the recorded delivery. It uses installed Chrome or Edge, or a Chromium executable set via `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. Use the [Phase 4C verification](VERIFICATION-PHASE4C.md) for live fleet and handoff checks.

See [VERIFICATION.md](VERIFICATION.md) for the package versions and evidence from this machine.

## Phase 1 · Room 102 delivery

From the checkout root, build both packages in the verified Humble environment.

```bash
cd "ROS2 Simulation"
source /opt/ros/humble/setup.bash
(cd ws && rosdep check --from-paths src --ignore-src && colcon build --symlink-install --packages-select mehmaan_phase0 mehmaan_hotel)
source ws/install/setup.bash
export ROS_LOCALHOST_ONLY=1 ROS_DOMAIN_ID=81 IGN_PARTITION=mehmaan-phase1
ros2 launch mehmaan_hotel hotel.launch.py
```

For a desktop launch, replace the last command with
`QT_QPA_PLATFORM=xcb ros2 launch mehmaan_hotel hotel.launch.py gui:=true`.
Headless mode starts the Fortress server with `-s --headless-rendering` for the GPU lidar.
The launch also starts the bridge, robot I/O, lidar-to-map localizer, Nav2, and the mission service.
Use a different `ROS_DOMAIN_ID` and `IGN_PARTITION` for each concurrent simulation.
Use the same values in the matching command terminal.

### Mission commands

In a second Bash terminal, source the same two setup files and export the same ROS and
Ignition variables. Each successful start returns an opaque mission ID.

```bash
ros2 service call /hotel/mission mehmaan_hotel/srv/Mission "{command: status}"
ros2 service call /hotel/mission mehmaan_hotel/srv/Mission "{command: start}"
ros2 topic echo /hotel/mission_state --qos-durability transient_local
```

After status reports `WAITING_FOR_LOAD` with message `waiting`, load the bin and send
the first command below. After `WAITING_FOR_COLLECTION` with message `waiting`, collect
the items and send the second. Replace `MISSION_ID` with the ID returned by `start`.

```bash
ros2 service call /hotel/mission mehmaan_hotel/srv/Mission "{command: load, mission_id: MISSION_ID}"
ros2 service call /hotel/mission mehmaan_hotel/srv/Mission "{command: collect, mission_id: MISSION_ID}"
```

The robot moves from the dock to the adjacent loading pad during the initial `DOCKED`
phase. Once it stops at the pad, the lid opens. Commands for the current handoff are
accepted only after measured lid position reaches the open limit. The controller
keeps velocity at zero during handoff and while the lid closes. It releases Nav2
velocity only with a fresh scan and fresh closed-lid feedback. A separate
short-range check on the same scan blocks translation toward a close obstacle. A successful Nav2
result is followed by a stationary pose check at the destination.

If the mission reports `RECOVERY_REQUIRED`, clear the obstruction and use `retry`
with its mission ID. This retries the failed leg after Nav2 terminates its previous
goal. Use `return` with the same ID to end an interrupted outbound mission at the dock.

```bash
ros2 service call /hotel/mission mehmaan_hotel/srv/Mission "{command: retry, mission_id: MISSION_ID}"
ros2 service call /hotel/mission mehmaan_hotel/srv/Mission "{command: return, mission_id: MISSION_ID}"
```

### Layout and localization

[layout.yaml](ws/src/mehmaan_hotel/config/layout.yaml) defines the dock `(-0.88, -0.40, π)`,
loading pad `(0.12, 0.04, 0)`, and Room 102 `(5.42, 4.10, 0)`. Positions use metres
in the Gazebo world and ROS `map` frame. Heading uses radians counterclockwise
from +X, with +Y to the left. The route runs east from reception, turns north, and
ends at the east-facing Room 102 recess. A launch builds the occupancy grid and
wall modules from this layout. The verifier can read the same default layout.

The map localizer matches simulated 360° lidar endpoints against the occupancy
grid's wall boundaries to publish `map → odom`. It initializes at the configured
dock pose and uses wheel odometry to predict motion between scan matches.
Fortress differential-drive wheel odometry supplies `odom → base_link`, and robot
I/O publishes the fixed `base_link → laser` transform. The verifier queries Gazebo's
model pose independently to measure error. All runtime ROS nodes use
the bridged simulation clock. Both costmaps use the 0.36 × 0.316 m collision
envelope, including the wheels, plus 0.015 m padding. The controller verifies
position within 0.15 m, heading within 0.16 rad, speed at or below 0.025 m/s and
0.05 rad/s, and a 0.5 s simulation-time settle before opening the lid or declaring
the robot docked. The physical dock is a pose destination. Charging and contact
detection are outside the mission.

### Verification commands

Run the driver from `ROS2 Simulation` in a terminal with the same environment
as the launch. The obstacle option inserts a temporary barrier during the second mission,
holds it until Nav2 aborts, removes it, and issues `retry` for the same mission. The GUI option uses Fortress's scene screenshot
service while the robot is stopped.

```bash
python3 -u verify-phase1.py --missions 3 --obstacle
python3 -u verify-phase1.py --missions 1 --screenshots verification/phase1
./verify-headless.sh
```

See [Phase 1 verification](VERIFICATION-PHASE1.md) for the measured results.

## Phase 2 · Deliver a website order to Room 102

The local profile connects one food robot to one ground-floor room. Open the
website in the same browser profile when switching Guest and Staff or reopening
tabs. A separate browser profile or private session gets its own stay, stock and
bill. The robot is shared across those stays and accepts one assignment at a time.

### Start the local delivery desk

Use Bash and Node 22.18 or newer. On this checkout Node is in
`$HOME/.local/bin`. Run the Phase 1 colcon build above first. From the
repository root, build the website once after changing its code.

```bash
cd /home/jenil/Mhemaan
export PATH="$HOME/.local/bin:$PATH"
npm ci
npm run build
```

Open three terminals in the repository root. In **each** terminal run
`source "ROS2 Simulation/phase2/local-env.bash"`. Then run one command per terminal.

| Terminal | Command |
| --- | --- |
| 1 · Gazebo, Nav2 and controller | `ros2 launch mehmaan_hotel hotel.launch.py` |
| 2 · Website | `export PATH="$HOME/.local/bin:$PATH"; npm start -- -H 127.0.0.1 -p 3022` |
| 3 · Website bridge | `python3 -u "ROS2 Simulation/phase2/bridge.py" --port 3022` |

For the Fortress desktop window add `gui:=true` to the launch in terminal 1.
Open [the local delivery desk](http://127.0.0.1:3022). A fresh stay starts with
Room 102 in the guest header and an empty order queue.

1. In **Guest → VAANI**, type or say “Two water bottles,” confirm the ₹40 quote, then choose **Add to room bill**.
2. Switch to **Staff → Order Queue**. Select **Assign food robot** on that order. Load the bin at reception when the card says **Ready to load**, then choose **Confirm bin loaded**.
3. Switch to **Guest → My Fleet**. Once the card says **At your door**, remove the bottles and choose **Confirm items collected**.
4. Watch for **Docking verified**. The same order appears in **My orders** and its charge remains on **Room bill**.

### Settings, ownership and recovery

The environment script sets `MEHMAAN_SIMULATION=ros102`, `PAL_ACCESS_MODE=demo`,
`PAL_MODE=demo`, an empty `PAL_DATABASE_URL`, and a dedicated SQLite
`PAL_DB_PATH` inside `phase2/.runtime/`. It configures `ROS_LOCALHOST_ONLY=1`,
`ROS_DOMAIN_ID=95` and `IGN_PARTITION=mehmaan-phase2`, sources Humble and the
workspace, and loads a private local bridge token shared by terminals 2 and 3.
The browser receives an HttpOnly profile-specific session cookie. Use a fresh
terminal without the Phase 2 environment to run the default Room 102 demo.

The PAL transaction checks the actor, stay, payment eligibility, robot, and
current mission. It reserves the singleton station and saves the assignment
together. The controller accepts a keyed start only at the previously observed
idle dock in the same controller process. The bridge reconnects by reading
`snapshot` on `/hotel/mission`. It also subscribes to `/hotel/mission_state` for
the detailed motion and lid event log. Each snapshot has a controller instance
ID, increasing sample number, simulation time, sensor freshness and remembered
handoff/docking results. PAL records changes even with every browser tab closed.

- **Busy** leaves a different session's order queued. Dispatch it when the robot becomes available.
- **Bridge offline** appears after 3.5 seconds without fresh reports or advancing simulation time, plus the next dashboard poll. Leave Gazebo and the website running and restart terminal 3 with the same settings. It resumes the existing mission.
- **Recovery required** preserves the last confirmed business state. For a failed Nav2 leg, inspect the robot and clear the cause, then use the Phase 1 `retry` service command with the active ROS mission ID printed in terminal 3. After a controller restart or an unexplained mission change the reservation stays held for manual reconciliation. Keep the SQLite file and logs for inspection.
- Loading and collection confirmations belong on the website during a website mission. A handoff performed directly in ROS requires reconciliation. The website uses measured handoff readiness and the controller’s verified dock completion.

### Repeat the Phase 2 checks

With **only terminal 1** running, start a new terminal in the repository root.
The verifier starts its own loopback production website and bridge, uses a fresh
SQLite database, and intentionally interrupts the bridge. It requires the
Playwright Chromium headless shell matching the repository lockfile. The
existing machine cache is shown below.

```bash
export PATH="$HOME/.local/bin:$PATH"
source "ROS2 Simulation/phase2/local-env.bash"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/ROS2 Simulation/.browsers"
node "ROS2 Simulation/phase2/verify.mjs"
```

Use `PHASE2_EVIDENCE=/path/to/output` to choose a fresh directory for bridge
and website logs and screenshots. Redirect stdout to save the verifier's pose
and billing measurements. For the standalone controller regression, with the
same launch idle and terminal 3 stopped, run
`python3 -u "ROS2 Simulation/verify-phase1.py" --missions 3 --obstacle`.

In a **fresh terminal** from the repository root, run the default profile checks.

```bash
export PATH="$HOME/.local/bin:$PATH"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/ROS2 Simulation/.browsers"
unset MEHMAAN_SIMULATION
npm run test:pal
npm run lint
npm run typecheck
npm run build
npm run verify:pal
```

See [Phase 2 verification](VERIFICATION-PHASE2.md) for measured results and limitations.

## Phase 3 · Live guest and staff views

Use the three-terminal [Phase 2 launch](#start-the-local-delivery-desk). After updating
this checkout rebuild the ROS workspace and the production website, and restart
Gazebo so the controller publishes the map transform in its snapshot.

```bash
cd /home/jenil/Mhemaan
export PATH="$HOME/.local/bin:$PATH"
source /opt/ros/humble/setup.bash
(cd "ROS2 Simulation/ws" && colcon build --symlink-install --packages-select mehmaan_phase0 mehmaan_hotel)
python3 "ROS2 Simulation/phase3/export-layout.py" --check
npm run build
```

Then source `ROS2 Simulation/phase2/local-env.bash` in each terminal and run
`ros2 launch mehmaan_hotel hotel.launch.py`, `npm start -- -H 127.0.0.1 -p 3022`,
and `python3 -u "ROS2 Simulation/phase2/bridge.py" --port 3022` respectively.
Open the website at [127.0.0.1:3022](http://127.0.0.1:3022) to establish the local demo session.

- **Staff → Simulation** opens `/simulation/staff` on the floor overview. **Staff → Order Queue → Open simulation** selects that card’s order. Assign the food robot in the queue. Once the robot stops at the pad and opens its bin, the simulation page offers **Confirm bin loaded**.
- **Guest → Simulation** opens `/simulation/guest` facing the Room 102 door. **Guest → My Fleet → Watch delivery** selects a specific order. The plaque illuminates when the order is received and turns green when collection is ready. Use **Confirm items collected** after removing the delivery.
- **Follow robot** tracks the current assigned robot. **Overview** or **Room view** returns to the fixed camera. Drag to orbit and scroll or pinch to zoom. The camera holds still by default. The guest view returns to the door when the assignment ends. The status and handoff controls remain usable without WebGL.

The server checks the current profile, session, role and stay for each page and
each `GET /api/simulation/{guest,staff}`. An optional `?order=ID` selects one
order inside that scope. The robot sample additionally requires the matching
order, reservation, robot, controller instance and mission. The browser polls
the same origin after each response with a 300 ms delay. It interpolates for up
to 200 ms between measured map poses and lid angles and holds the last known
transform on a stale feed. Reduced motion applies each fresh sample directly.
The physical simulation uses ROS metres and CCW radians. The Three.js scene uses
`(map.x, height, -map.y)` and yaw about its positive Y axis. To update the
bundled geometry after changing Phase 1 coordinates, run
`python3 "ROS2 Simulation/phase3/export-layout.py"` and rebuild.

To reproduce the live page check, leave only the Gazebo terminal running, source
the local environment in the verifier terminal, and use the built app and Playwright
browser cache. The verifier starts a separate website on port 3023, its own bridge
and a fresh temporary PAL database. It captures the actual viewport throughout the mission.

```bash
export PATH="$HOME/.local/bin:$PATH"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/ROS2 Simulation/.browsers"
source "ROS2 Simulation/phase2/local-env.bash"
node "ROS2 Simulation/phase3/verify.mjs"
```

Set `PHASE3_EVIDENCE` to a different directory to keep previous captures.
See the [Phase 3 report](VERIFICATION-PHASE3.md) for the screenshots, live sequence and measured results.

On this Ubuntu machine the Phase 3 verifier uses Chromium’s Intel Vulkan
renderer through ANGLE. Set `PHASE3_ANGLE=swiftshader` to run the same rendering
checks in software. The live sequence is an accelerated replay of captured
browser frames. Its playback duration is independent of ROS simulation time.

## Phase 4B.1 · LiDAR and corridor encounters

Open **Reception → Fleet → LiDAR view** to display the measured scan in robot coordinates. Forward is up. The dashed sector monitors crossing motion, the amber and red bands show the velocity gate, and the gold line shows the current Nav2 path. A stale feed hides the scan. The overlay starts closed and is available to Reception. Guests can see a corridor wait for their own active delivery.

To run an isolated headless demo, use these environment settings in both terminals from the checkout root. Keep the normal hotel on its existing domain. Build once before sourcing the workspace.

```bash
source /opt/ros/humble/setup.bash
(cd "ROS2 Simulation/ws" && colcon build --symlink-install --packages-select mehmaan_hotel)
source "ROS2 Simulation/ws/install/setup.bash"
export ROS_LOCALHOST_ONLY=1 IGN_IP=127.0.0.1 ROS_DOMAIN_ID=92 IGN_PARTITION=mehmaan-4b1-accept-actors
ros2 launch mehmaan_hotel hotel.launch.py
```

In the second terminal, source and export the same settings, then run one encounter at a time from the verified dock. Each starts a Room 108 mission, handles the simulated load and collection, and checks the returned robot against the Gazebo world pose. The full obstruction waits for Nav2 recovery before removing the cart and retrying the same mission. Ordinary hotel deliveries do not spawn these actors.

```bash
python3 -u "ROS2 Simulation/phase4b1/scenarios.py" clear
python3 -u "ROS2 Simulation/phase4b1/scenarios.py" crossing
python3 -u "ROS2 Simulation/phase4b1/scenarios.py" cart
python3 -u "ROS2 Simulation/phase4b1/scenarios.py" block
python3 -u "ROS2 Simulation/phase4b1/scenarios.py" stale
```

For the authenticated demo, start with an idle isolated launch. From the checkout root, use the repo's Node version, build the app and run the browser verifier. It creates a temporary database and listens on loopback port 3031. [Measured results and evidence](VERIFICATION-PHASE4B.1.md)

```bash
export PATH="$HOME/.local/bin:$PATH" PLAYWRIGHT_BROWSERS_PATH="$PWD/ROS2 Simulation/.browsers"
npm run build
PHASE4B1_CROSSING=1 PHASE4B_EVIDENCE="$PWD/ROS2 Simulation/verification/phase4b1/web-repeat" \
  node "ROS2 Simulation/phase4b/verify-hotel.mjs"
```
