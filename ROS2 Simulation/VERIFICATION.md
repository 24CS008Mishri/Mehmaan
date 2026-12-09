# Phase 0 verification · 6 December 2026

## Checkout inspection

The checkout was on `main` at `c8c2d08`, tracking `origin/main`. No `AGENTS.md` was present in the checkout or its parent directories. The pre-existing untracked `3D-hotel-ref/` directory was present at the start.

| Inspected | Observation |
| --- | --- |
| `app/api/pal/route.ts`, `lib/pal/local-fleet.ts`, `lib/pal/worker-fleet.ts` | PAL owns session authorization and stores delivery status. In local demo mode the cookie scopes the state, and switching roles within that session preserves the demo orders. |
| `lib/operations.ts`, `workflows/robotics/delivery-controller.ts` | The reducer checks the order, robot and mission before assigning and applying load, progress and handoff. The browser simulation advances the mission and reports its state. |
| `public/hotel-world/room-routes.json`, `lib/order-details.ts` | Room 1002 has a straight 1 m route. The four mapped rooms are 1002, 2013, 3014 and 3005. The roster defaults to Robot 1 and Robot 2. |
| `front-desk/useFleet.ts`, `workflows/robotics/physics.worker.ts` | The browser fleet polls for missions, sends them to the MuJoCo worker, and sends position and status updates to PAL. |

## Existing app

Node `v22.23.5` met the checkout’s Node.js 22.18+ requirement. npm was `10.9.9`.

| Command | Result |
| --- | --- |
| `npm ci` | Exit 0. Installed 477 packages. npm reported 3 audit findings. |
| `npm run test:pal` | Exit 0. All 86 tests passed across 3 files. |
| `npm run lint` | Exit 0, including a rerun with the Phase 0 verifier present. |
| `npm run typecheck` | Exit 0, including a rerun with the Phase 0 verifier present. |
| `NEXT_TELEMETRY_DISABLED=1 npm run build` | Exit 0. The production build generated the home, guest and PAL routes. |
| `node "ROS2 Simulation/verify-room-1002.mjs"` | Exit 0. Ordered two bottles of water for ₹40, charged the room bill, assigned Robot 1, confirmed the load, observed transit and arrival, confirmed collection, and checked the order’s persisted `collected` flag. |

The browser used an isolated SQLite database and Chromium SwiftShader. That browser setting is separate from the Gazebo GUI renderer. Earlier verifier attempts raised `MODULE_NOT_FOUND` for the preload path and then timed out locating the order across two independent demo sessions. Correcting the verifier path and using one guest/staff session resolved both. The actual output is in [room-1002.log](verification/room-1002.log). App checks and build output are in [app-checks.log](verification/app-checks.log) and [app-build.log](verification/app-build.log).

## Host preflight

Ubuntu 22.04.5 LTS (Jammy), x86_64 / amd64, Intel Core i7-12650H. Initial machine checks reported 15 GiB RAM with 8.6 GiB available and 44 GiB free on the 59 GiB workspace filesystem. No ROS, Gazebo, rosdep or colcon package was installed at preflight. The later machine snapshot was taken after npm dependencies and Chromium were present. [Environment snapshot](verification/environment-before.log)

The desktop OpenGL probe on display `:0` reported direct rendering, acceleration enabled, and `Mesa Intel(R) Graphics (ADL GT2)`, OpenGL 4.6, Mesa 23.2.1. The Intel device used the `i915` kernel driver. PCI enumeration also identified NVIDIA `10de:2822`, and the desktop probe selected Intel. [OpenGL probe](verification/desktop-opengl.log)

## ROS and Gazebo setup

The Ubuntu installer exited 0. The official ROS apt repository installed the packages below. `sudo rosdep init` created the system source list and `rosdep update --rosdistro humble` updated the local cache. After installation, the workspace filesystem had 39 GiB free and the system had 8.5 GiB RAM available. [Installer output](verification/install.log) · [Installed package and environment versions](verification/environment-after.log)

| Component | Installed version |
| --- | --- |
| ROS 2 Humble base | `0.10.0-1jammy.20261110.134139` |
| Humble ros_gz metapackage | `0.244.27-1jammy.20261123.223715` |
| Humble ros_gz_bridge | `0.244.27-1jammy.20261110.110817` |
| Gazebo Fortress simulator and plugins | `6.18.0-1~jammy` |
| Ignition CLI | `1.5.0-1~jammy` |
| Nav2 | `1.1.20-1jammy.20261123.222744` |
| Nav2 bringup | `1.1.20-1jammy.20261123.224650` |
| rosdep | `0.27.0-1` |
| colcon core | `0.21.3+upstream-1` |
| colcon common extensions | `0.3.0-100` |
| ROS apt source | `1.3.0~jammy` |
| Mesa utilities | `8.4.0-1ubuntu1` |

The release-asset download temporarily stalled and the additional installer invocation exited 100 while the original installation proceeded. The reproducible installer uses an IPv4 request with a download timeout. The initial direct SDF check also reported `Error Code 13 ... Unable to find uri[model://phase0_robot]`. Supplying `SDF_PATH` for the standalone parser resolved the include. Gazebo itself resolved it through `IGN_GAZEBO_RESOURCE_PATH`. [SDF validator output](verification/sdf.log)

```bash
cd "ROS2 Simulation"
source /opt/ros/humble/setup.bash
(cd ws && rosdep check --from-paths src --ignore-src && colcon build --packages-select mehmaan_phase0)
SDF_PATH="$PWD/ws/src/mehmaan_phase0/models" ign sdf -k ws/src/mehmaan_phase0/worlds/smoke.sdf
ign sdf -k ws/src/mehmaan_phase0/models/phase0_robot/model.sdf
./verify-headless.sh
./verify-gui.sh
```

## Smoke evidence

| Check | Result |
| --- | --- |
| Workspace dependencies and build | `rosdep check` reported all dependencies satisfied. Colcon built one package. [Build output](verification/workspace-build.log) |
| SDF | Fortress validated both the smoke world and the standalone robot model. [SDF output](verification/sdf.log) |
| Headless world and bridge | `ign gazebo -s -r -v 4` initialized world `phase0` with the display variables unset. The bridge created ROS → Gazebo Twist and Gazebo → ROS odometry mappings. [Gazebo server](verification/gazebo-headless.log) · [Bridge](verification/bridge.log) |
| Motion and odometry | A 0.25 m/s ROS Twist for 3 s moved the model **0.754037 m** in Fortress’s independent `ign model --pose` reading. ROS odometry advanced **0.758000 m** with a fresh timestamp. The motion check exited 0. [Headless motion](verification/headless.log) |
| GUI renderer | The separate Ogre2 GUI launched on XWayland. Ogre reported `GL_RENDERER = Mesa Intel(R) Graphics (ADL GT2)`. The GUI ran until the scheduled timeout. Hardware rendering succeeded without a software fallback. [GUI output](verification/gui.log) |

The first motion verifier run raised `ValueError: could not convert string to float: '-0.000000 -0.000000 -0.000011'` because the installed Fortress CLI separates pose coordinates with spaces. The verifier now accepts both the installed format and the pipe-separated format shown in the older CLI documentation. [Headless output and retry](verification/headless.log)

## Files added

All additions are inside `ROS2 Simulation`.

- `README.md` and `VERIFICATION.md` document setup, commands, and observations.
- `install-ubuntu-22.04.sh` and `check-environment.sh` install and inventory the host packages.
- `verify-headless.sh`, `verify-motion.py`, and `verify-gui.sh` run and verify the Fortress smoke checks.
- `verify-room-1002.mjs` exercises the existing app in an isolated browser demo.
- `ws/src/mehmaan_phase0/` contains the package manifest, CMake install rules, smoke world, and robot model.
- `verification/` holds command output. The local `.gitignore` covers build output, downloaded browsers, and transient status files.
