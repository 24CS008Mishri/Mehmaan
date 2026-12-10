# Room 102 order handling and Fleet regression

## Existing hotel orders

Read-only inspection of `.mehmaan/pal.sqlite` found both orders tied to the current Room 102 stay. Each contained two water bottles, had one paid ₹40 charge, and already had its stock reserved.

| Order | What blocked dispatch |
| --- | --- |
| `34672e60-b3e2-4bc5-a36a-f052e8c96762` | Eligible and visible to Workers. A Worker claim was required. The order had no claim, assignment or fulfillment issue. |
| `29a8f903-da85-4391-a5ad-126c06b1770e` | Eligible and visible to Workers. A Worker claim was required. The order had no claim, assignment or fulfillment issue. |

The live controller was at `DOCKED / idle` with fresh telemetry, a verified pose near `(-0.88, -0.40, π)` and an empty reservation. Payment and ROS availability passed for both rows. The pre-fix reproduction used two test orders with the same items, charge and stay configuration. Both projected as `Waiting` for the Worker. Reception displayed the generic `Waiting for assignment` label. [Baseline output](verification/pre-phase4a/baseline.log)

## Causes and changes

- **Order workflow visibility.** Reception's generic queued status failed to show that a Worker had to claim each order first. Assign in Prepare & Load also silently disabled for several different reasons. The order reducer and payment records already supported the two orders. Reception and Worker now use the same request status and receive a reason derived from the server's station state. The claiming Worker retains sole authority to send and load the assigned robot.
- **Fleet pose selection.** The staff feed asked for a mission pose whenever the selected order was queued and used the unreserved pose only with no order or a docked order. Queued orders have no ROS mission, so a ready bridge returned an empty pose. Reception now sources Fleet pose from the verified controller independently of order selection. Guests continue to receive only their own stay's mission pose. The live feed rejects stale samples and the display labels missing telemetry. The independent replay is still available.
- **Handoff guard.** The write checks the current controller mission, boot, phase and physical handoff gate. The latter means the robot is stopped, within the target tolerance and has the lid open.

## Click paths

- **Reception:** Sign in → **Orders**. Match the reference and read **Needs Worker claim**, **Ready for assignment**, or the reason the robot is unavailable. Open **Fleet** to see the robot at the dock or in motion.
- **Worker:** Sign in → **Request Queue** → locate the order reference → **Claim request**. The app opens **Prepare & Load**. Choose **Assign food robot**, then **Open Room 102 simulation**. Choose **Confirm bin loaded** when it appears.
- **Guest:** Sign in for the active Room 102 stay → **My Fleet** → **Watch delivery** on the matching order → **Confirm items collected** when the robot is ready. The order shows **Docking verified** after the return.

## Files

- `app/api/pal/route.ts`, `lib/worker-requests.ts`, `lib/pal/contracts.ts` and `lib/pal/worker-fleet.ts` share queue state and robot availability.
- `front-desk/FrontDesk.tsx`, `WorkerDashboard.tsx` and `WorkerDeliveryControls.tsx` expose the next action.
- `ROS2 Simulation/phase2/server.ts` validates handoffs and supplies station status. `phase3/feed.ts` and `phase3/Simulation.tsx` handle Fleet pose and telemetry state.
- `lib/pal/worker-assistant.test.ts` updates its fixture for the queue payment field.

## Verification setup

Built with `npm run build` and ran the production app on `127.0.0.1:3031` against a separate temporary SQLite database. The isolated ROS launch used domain 97 and Ignition partition `mehmaan-regression`. From the repository root, the processes were `ros2 launch mehmaan_hotel hotel.launch.py`, `node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3031` and `python3 -u "ROS2 Simulation/phase2/bridge.py" --port 3031`. The fixture used two Worker accounts, two guest stays and mock addresses with email delivery disabled. Playwright used separate authenticated browser contexts and SwiftShader. Order and payment setup used the hotel API. Claim, assignment, loading and collection used browser controls.

`npx vitest run` passed all 195 tests. `npm run lint`, `npm run typecheck`, `npm run build` and `git diff --check` passed. The original local service served the updated queue bundle and the standalone replay rendered and played in a browser at port 3000. Hot reload applied the code without a live-service restart. The live database was inspected read-only. Its serialized hotel state hash matched before and after, and its reservation remained empty with the controller docked. [Read-only state evidence](verification/pre-phase4a/local-state.log)

### Two consecutive test deliveries

| Test order | Mission | Room position / yaw error | Dock position / yaw error |
| --- | --- | --- | --- |
| `d50ad7a2-38bb-4d6c-a8d3-173379bcdd39` | `44cbef0587f94c949945aaab50704a4a` | 0.06113 m / 0.03342 rad | 0.05277 m / 0.02004 rad |
| `6d261400-f704-4ea3-90fd-b0a40f9a65ca` | `977cca4999ef49aa8489ea3a6118cd66` | 0.06286 m / 0.03624 rad | 0.05640 m / 0.03110 rad |

Both orders appeared in the test queue. The Worker claimed both and dispatched one at a time. The second displayed **Robot busy with another delivery** until the first docked. A second Worker could neither claim the first order nor retrieve its selected mission. The guest in Room 1002 was denied both mission look-up and collection. Both authorized collection actions were exercised using the Room 102 browser UI on the same stay. The two missions ran on one simulator launch. The browser driver resumed after a Playwright context error and a missed in-transit heading. The during-delivery image was captured at the Room 102 handoff. [Mission evidence](verification/pre-phase4a/missions.log)

Pausing only the isolated bridge caused the Fleet feed to return offline with no pose. Resuming it restored the verified dock pose. [Stale telemetry evidence](verification/pre-phase4a/stale.log)

[Fleet before assignment](verification/pre-phase4a/fleet-before.png) · [Fleet during the first delivery](verification/pre-phase4a/fleet-during.png) · [Fleet after docking](verification/pre-phase4a/fleet-after.png)

The final audited test state had two collected orders, two paid charges, and one stock deduction of two bottles per order. Water stock went from 60 to 56. The first checkout browser completed the first delivery. A separate fallback browser clicked the second collection while the original test browser was still waiting for its control. The final audit linked charges by order ID. [Order audit](verification/pre-phase4a/orders-after.log)
