# Phase 1 verification · Room 102

## Environment and scope

Ubuntu 22.04.5 amd64, ROS 2 Humble, Gazebo Fortress 6.18.0, ros_gz 0.244.27, and Nav2 1.1.20. I read the repository and Phase 0 instructions before editing. The checkout was on `main` with the existing untracked `3D-hotel-ref/` and `ROS2 Simulation/` folders. The scene took its warm plaster, dark walnut, and brass details from the reference corridor.

The active localization method matches lidar endpoints against the occupancy grid boundaries. It uses wheel odometry to predict the next pose and publishes `map → odom`. The Gazebo model pose is read only by the verifier. The controller uses simulation time, the Nav2 result, map-localized pose, wheel speed and measured lid angle. The mission limits are 0.15 m and 0.16 rad at both Room 102 and the dock. Nav2 uses its tighter 0.07 m and 0.075 rad goal tolerances.

## Commands

From `ROS2 Simulation`:

```bash
source /opt/ros/humble/setup.bash
(cd ws && rosdep check --from-paths src --ignore-src && colcon build --symlink-install --packages-select mehmaan_phase0 mehmaan_hotel)
source ws/install/setup.bash
export ROS_LOCALHOST_ONLY=1 ROS_DOMAIN_ID=94 IGN_PARTITION=mehmaan-phase1-headless-94
ros2 launch mehmaan_hotel hotel.launch.py
```

In a second terminal with the same environment:

```bash
python3 -u verify-phase1.py --missions 3 --obstacle
```

For the GUI run, use `ROS_DOMAIN_ID=93`, `IGN_PARTITION=mehmaan-phase1-gui-93`, and
`QT_QPA_PLATFORM=xcb ros2 launch mehmaan_hotel hotel.launch.py gui:=true`.
The driver command was `python3 -u verify-phase1.py --missions 1 --screenshots verification/phase1`.
The Phase 0 rerun used `./verify-headless.sh`. [Build log](verification/phase1/build.log) · [Phase 0 log](verification/phase1/phase0-rerun.log)

## Bring-up changes

- Humble rejected YAML anchors in the generated Nav2 parameters. The parameters now use plain mappings. [Initial launch log](verification/phase1/headless-initial.log)
- Nav2 advertised its action before activation. The mission controller now checks the navigator lifecycle state before accepting a start. I also stopped an overlapping same-domain launch when it produced conflicting clock and TF data. [Startup logs](verification/phase1/headless-startup-retry.log) · [Overlap log](verification/phase1/headless-overlap.log)
- AMCL's first run reported a valid dock pose while the model was 0.278 m away. A subsequent AMCL run exceeded the room position tolerance by 0.588 m. These map-based runs failed the independent Gazebo check and are excluded from the final counts. [Dock mismatch](verification/phase1/dock-localization-initial.log) · [Room mismatch](verification/phase1/amcl-room-mismatch.log)
- The scan matcher initially stamped corrections at scan time. Nav2 requested newer odometry timestamps and reported future extrapolation. The correction now has a 0.22 s transform tolerance. [Initial scan-matcher launch](verification/phase1/scan-transform-launch.log)
- Concurrent bring-up exposed a Nav2 action acknowledgment timeout. The final parameters allow 350 ms for the acknowledgment and use a 20 ms behavior-tree tick. I stopped leftover test process groups before the final isolated headless run. [Timeout log](verification/phase1/concurrent-nav-launch.log) · [Overlap log](verification/phase1/leftover-process-retry.log)

- The first obstacle test recorded contact at x=1.580 m. The Humble obstacle source's default maximum height was zero, which filtered out the 0.28 m laser points. Both costmaps now set a per-source maximum height, and the mission velocity gate checks fresh lidar returns before permitting translation. The verifier requires a stationary hold with clearance from the barrier. [Initial obstacle log](verification/phase1/obstacle-contact-initial.log)

- The first SDF validation flagged duplicate visual and collision names. The generated visuals and collision elements now have distinct names. [Initial validator output](verification/phase1/sdf-initial.log) · [Passing validator output](verification/phase1/sdf.log)
- The first successful arrival after `retry` exposed a verifier bug. While checking the dock leg, it matched the earlier recovery event for the room leg. The verifier now matches both the mission ID and destination. [Initial recovery run](verification/phase1/recovery-verifier-initial.log)

## Files changed

- `README.md` and `VERIFICATION-PHASE1.md`
- `verify-phase1.py`
- `ws/src/mehmaan_hotel/CMakeLists.txt`, `package.xml`, and `srv/Mission.srv`
- `ws/src/mehmaan_hotel/config/layout.yaml`, `nav2.yaml`, and `navigate.xml`
- `ws/src/mehmaan_hotel/launch/hotel.launch.py` and `scene.py`
- `ws/src/mehmaan_hotel/scripts/map_localizer.py`, `mission_controller.py`, and `robot_io.py`
- `verification/phase1/` logs and GUI captures. The Phase 0 replay refreshed the existing generated Gazebo server and bridge logs.

## Results

The [headless mission log](verification/phase1/headless-missions.log) records complete
mission IDs, phase transitions, explicit confirmations, lid feedback, Nav2 results,
and poses. Nav2 status 4 means succeeded, and status 6 means aborted.

**Confirmation gates passed.** The verifier sampled Gazebo's model pose before and
after a three-second hold at the loading pad and at Room 102. It sent collection
before departure and sent the previous mission's load confirmation during the next
mission. Both were rejected. The mission log records lid angles on opening and again
before enabling navigation.

**Obstacle and recovery passed.** During headless mission 2, the robot was moving
at x=0.795 m when the test inserted a barrier centered at x=1.85 m. It stopped at
x=1.150 m and had zero measured XY and yaw drift at six-decimal precision over
four seconds. The barrier's near face was x=1.760 m, leaving approximately
0.430 m between the front of the robot and the barrier. Nav2 repeatedly reported
that it could not plan a route, then aborted with status 6. The mission entered
`RECOVERY_REQUIRED`. After removal, `retry` accepted the same mission ID and the
robot delivered to Room 102 and returned to the dock.
[Planner output](verification/phase1/headless-launch.log)

**GUI delivery passed.** Ogre2 used hardware-accelerated Intel Mesa OpenGL.
[GUI mission log](verification/phase1/gui-mission.log) ·
[Renderer output](verification/phase1/gui-renderer.log) ·
[Loading bay screenshot](verification/phase1/loading.png) ·
[Room 102 screenshot](verification/phase1/room102.png)

**Phase 0 passed again.** The original headless world moved 0.739537 m and its
ROS odometry advanced 0.743500 m. The build and Fortress SDF validator also passed.
[Phase 0 replay](verification/phase1/phase0-rerun.log) · [SDF validator](verification/phase1/sdf.log)

The dock is validated by pose and heading. There is a simulated dock fixture and
indicator, with no charging or contact protocol. The scan matcher assumes a known
starting pose at the dock. The tested route uses one robot on one floor.

### Independent Gazebo pose errors

All three headless missions completed from the same launch. Errors below are absolute position and heading relative to the layout goals.

| Run | Mission ID | Nav2 statuses | Room 102 error | Dock error |
| --- | --- | --- | --- | --- |
| Headless 1 | `7b7c6d7e3347447d808d58e64a93bdaa` | 4 → 4 → 4 | 0.064242 m / 0.016698 rad | 0.055268 m / 0.000823 rad |
| Headless 2 | `e5e85e0b0dbb4c429b3bca663c2fd092` | 4 → 6 → 4 → 4 | 0.063187 m / 0.014076 rad | 0.060649 m / 0.007123 rad |
| Headless 3 | `055489685d844885ad493004b87c99b4` | 4 → 4 → 4 | 0.062922 m / 0.002361 rad | 0.057527 m / 0.028613 rad |
| Gui 1 | `83ca790f9ad84824a4e1f29dce1c5d17` | 4 → 4 → 4 | 0.062648 m / 0.031873 rad | 0.057118 m / 0.031003 rad |
