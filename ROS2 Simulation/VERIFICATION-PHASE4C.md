# Three-floor delivery verification

One authenticated hotel dispatches each claimed food or amenity order to its floor robot. Each bridge has its own durable reservation and fixed robot identity. Each floor has an independent Fortress world and ROS domain, with its own map, transforms, simulated clock and Nav2 stack. The dashboards place floor-local poses on the corresponding hotel level. The floors have no connecting physics or elevator.

| Robot | Bidirectional Nav2 plans | Independent Gazebo delivery | Door error (m / rad) | Dock error (m / rad) | Authenticated delivery |
|---|---|---|---|---|---|
| 1 | 101–108, pass | 108 | 0.061 / 0.045 | 0.062 / 0.035 | 101, pass |
| 2 | 201–208, pass | 208 | 0.066 / 0.015 | 0.021 / 0.060 | 201, pass |
| 3 | 301–308, pass | 308 | 0.063 / 0.005 | 0.020 / 0.069 | 301, pass |

- All 48 path requests passed. The three robots completed simultaneous round trips within the 0.15 m and 0.16 rad tolerances. Six distinct rooms received end-to-end simulated deliveries. Each controller also rejected a destination belonging to another floor.
- The authenticated test exercised automatic assignment after Worker claim, gated loading, guest collection, return, charge and stock accounting using a temporary SQLite database. A browser switched among the three Fleet cutaways and checked robot markers and fresh LiDAR.
- Robot 2 lost its scan while moving at 0.228 m/s. Its final drive topic produced 34 consecutive zero commands and odometry recorded 41 stationary samples during the hold. Fresh scans restored motion and the same order finished. Each domain had one final drive publisher.
- Robot 3 yielded for 2.03 s in a pedestrian crossing, with 2,011 measured hits, a 0.367 m clearance lower bound and zero actor contacts. The same mission completed at Room 308 and docked. The Phase 4B.1 cart and full-block scenarios remain available. Those two scenarios were not repeated on the upper floors.
- The existing 293 application tests, lint, typecheck and production build passed. After local launch the original hotel state payload had the same SHA-256 as before testing. The two original Room 102 orders were preserved.

[Measured results and mission IDs](verification/phase4c/acceptance.log)

## Repeat the checks

For the local hotel run `npm run dev:hotel` at the repository root. The local service uses domains 95–97. For isolated verification, run the following in a separate terminal per floor, setting N to 1, 2 or 3. Repeat the environment setup in each matching verifier terminal.

```bash
N=1
source /opt/ros/humble/setup.bash
source "ROS2 Simulation/ws/install/setup.bash"
export ROS_DOMAIN_ID=$((80+N)) ROS_LOCALHOST_ONLY=1 IGN_IP=127.0.0.1
export IGN_PARTITION=phase4c-check-$N
ros2 launch mehmaan_hotel hotel.launch.py robot:=$N
```

Run the route verifier on each floor. When all robots have docked, use the isolated hotel verifier against the three running simulators. It starts its own production app on port 3036 and creates its own accounts and database. Source the ROS workspace first.

```bash
python3 "ROS2 Simulation/phase4c/verify.py" "$N"
# In the repo root with the production build available
node "ROS2 Simulation/phase4c/verify-hotel.mjs"
# In the Robot 2 verifier shell during its authenticated mission
python3 "ROS2 Simulation/phase4c/verify-scan.py"
# In the Robot 3 verifier shell once all deliveries are complete
python3 "ROS2 Simulation/phase4b1/scenarios.py" crossing --robot 3
```
