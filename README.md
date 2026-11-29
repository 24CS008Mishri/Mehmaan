# Mehmaan

Mehmaan is a voice-first front desk for Indian budget hotels, built for India Runs on Voice. It uses the Hotel Operations dashboard stylesheet and its browser-based MuJoCo robot.

## Run locally

Use Node.js 22.18 or newer. From the `mehmaan` directory, run:

```sh
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The front desk opens without environment variables or API keys. The dev and build commands copy the MuJoCo WASM assets from the installed npm package.

For a production build, run `npm run build` followed by `npm start`.

## Staff dispatch demo

In Guest mode, place room-service orders through the front desk. In Staff mode, open **Order Queue**, select an order, choose a robot, and confirm the assignment. Wait for the bin to open, then confirm loading. Staff can also release the assignment while the robot is still at the desk. Open **Fleet** to follow each delivery and the return to the desk.

The default roster has two robots. Set `NEXT_PUBLIC_MEHMAAN_ROBOT_COUNT=1` in `.env.local` and restart the dev server or rebuild to run with one robot. Each robot uses its own MuJoCo worker and corridor instance. The views show independent routes without shared physics or robot-to-robot interactions.

Guests can open **My Fleet**, choose their room and order, and watch that order’s robot deliver and park back at the desk. Staff can watch every robot in **Fleet**. Switching views within the tab keeps the simulations running. Room selection and the Guest/Staff switch are demo controls, with no guest authentication.

Orders, stock, and last known progress are saved in the browser. After refresh, staff can review interrupted assignments in **Order Queue** or **Fleet** and explicitly return undelivered orders to the queue. For an order last seen at the room, staff can also record a confirmed handover. Use the Guest and Staff views in the same browser tab for the demo. Staff mode is a demo role selector.

## Billing demo

In Guest mode, order chai and sweet lassi for ₹90 and choose **Pay ₹90 now**, then **Simulate successful payment**. Order a paneer sandwich and coffee for ₹150, add it to **Room bill**, then request **Pay cash at reception**. Add another ₹40 coffee before switching to Staff → **Cash confirmations** to record the ₹150. Return to Guest → **Room bill** to pay the remaining ₹40 online and view the receipts. **Checkout** becomes available after all charges and payment choices are cleared.

Payments are simulated. Billing is saved in the browser and both roles use the current tab's store. Completing checkout and starting a new demo stay in the same room opens a fresh folio.

In Staff → **Accounting**, search current or checked-out stays to see balances, orders, and the orders covered by each receipt. Confirm pending cash directly in the stay ledger. Pending cash is included in the outstanding balance until reception confirms it.

