# Mehmaan

Mehmaan is a voice-first front desk for Indian budget hotels, built for India Runs on Voice. It uses the Hotel Operations dashboard stylesheet and its browser-based MuJoCo robot.

## Run with Docker Compose

From the repository root, run `docker compose up --build` and open [http://localhost:3000](http://localhost:3000). The Guest Front Desk opens in demo mode without provider keys. Compose keeps demo data in a named volume. Set `SARVAM_API_KEY` in the shell or in a root `.env` file to enable Sarvam voice features.

## Run locally

Use Node.js 22.18 or newer. From the repository root in PowerShell (for a fresh setup), run:

```sh
npm.cmd ci
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
npm.cmd run dev -- --hostname 127.0.0.1
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). The local demo opens on the Guest Front Desk for room 1002 without a login. Use **Guest | Staff** in the header to switch in the same tab. Demo mode needs no provider keys. The dev and build commands copy the MuJoCo WASM assets from the installed npm package.

For a production build, run `npm run build` followed by `npm start`.

## Staff dispatch demo

In Guest mode, place room-service orders through the front desk. In Staff mode, open **Order Queue**, select an order, choose a robot, and confirm the assignment. Wait for the bin to open, then confirm loading. Staff can also release the assignment while the robot is still at the desk. Open **Fleet** to follow each delivery and the return to the desk.

The default roster has two robots. Set `NEXT_PUBLIC_MEHMAAN_ROBOT_COUNT=1` in `.env.local` and restart the dev server or rebuild to run with one robot. Each robot uses its own MuJoCo worker and corridor instance. The views show independent routes without shared physics or robot-to-robot interactions.

Guests can open **My Fleet**, choose one of their stay’s orders, and watch its assigned robot. Staff can watch every robot in **Fleet**. In the local demo, you can switch to Guest immediately after loading and watch the same delivery continue. The order shows **Delivered** after collection while the robot returns to the desk.

Orders, stock and last reported progress are saved on the server. Staff can recover interrupted assignments in **Order Queue** or **Fleet**.

## Billing demo

In Guest mode, order chai and sweet lassi for ₹90 and choose **Pay ₹90 now**, then **Simulate successful payment**. Order a paneer sandwich and coffee for ₹150, add it to **Room bill**, then request **Pay cash at reception**. Add another ₹40 coffee before switching to Staff → **Cash confirmations** to record the ₹150. Return to Guest → **Room bill** to pay the remaining ₹40 online and view the receipts. **Checkout** becomes available after all charges and payment choices are cleared.

Payments are simulated. Both roles read the same ledger. After checkout, reception can open the next stay from **Accounting ? Checked-out stays** and provide a private access code.

In Staff → **Accounting**, search current or checked-out stays to see balances, orders, and the orders covered by each receipt. Confirm pending cash directly in the stay ledger. Pending cash is included in the outstanding balance until reception confirms it.

## Inventory demo

Use Staff → **Stock** to create an item, set its price, receive stock, or record wastage and physical-count corrections. The drawer shows activity and links reservations to their orders. Try “Add 10 bottles of masala chaas and set the price to 45 rupees” through the voice input, then review and confirm the proposed change.

Guests can browse **Menu** or order by name or spoken alias from the front desk. **Review order** shows the current total before the order reserves stock. Placed orders retain their original item names, quantities, and unit prices. Inventory and billing share the same server database.

**Talk to Mehmaan** listens again after each reply until you select **End conversation**. Read your transcript, Mehmaan’s reply, and **Earlier captions** in the conversation. **Use manual mode** restores **Done speaking**. **Use Wispr Flow** and **Type instead** keep text editable until you press **Send**. Set `SARVAM_API_KEY` in `.env.local` for multilingual recognition, translation and audio where supported. **Tavus face** is visible and disabled. See [local voice setup and verification](docs/pal.md).

