# Mehmaan

**A multilingual, voice-first front desk for India's small hotels.**

Ask for two bottles of water, add the order to your room bill, and watch a simulated robot deliver it to your door. **VAANI** serves guests. **MAYA** helps staff run the desk, manage stock, and settle bills.

Built for the **Scaler × Wispr Flow Hackathon** · **Small Business track**.

[Run the demo](#running-it) · [Architecture](#architecture) · [Repository layout](#repository-layout)

![VAANI, the Mehmaan Guest Front Desk for room 1002](assets/guest-front-desk.png)

## Why

A room-service call creates work across the front desk, inventory, and billing. Staff have to check what's available, record the room and order, and pass it on for delivery. Mehmaan keeps that workflow in one place, with a guest front desk and staff dashboard that use the same records.

## What it does

| Workflow | What you can do |
| --- | --- |
| Guest front desk | Ask hotel questions, order room service, amend eligible orders, and report problems. |
| Staff operations | Review requests, assign deliveries, receive stock, record wastage, and update prices. |
| Delivery | Load an assigned robot, follow its trip in **My Fleet**, and confirm collection at the door. |
| Billing | Add an order to the room bill, record cash at reception, or try simulated online payment. |

Guests and staff can speak or type. **Tap to speak** uses browser speech recognition where supported. **Use Wispr Flow** opens an editable draft for dictation. Sarvam is available as an optional speech and translation provider. [Staff dashboard preview](assets/staff-operations.png)

## Delivery simulator

Staff assign the order and confirm the bin is loaded. The robot drives to the room, waits for collection, and returns to the desk. **MuJoCo WebAssembly** runs the physics in a Web Worker, and **Three.js** renders the live view.

![Mehmaan's guest delivery tracker showing the simulated robot at the door of room 1002](assets/robot-simulator.png)

## Architecture

```mermaid
flowchart LR
    UI["VAANI and MAYA dashboards"] --> API["Next.js hotel API"]
    API --> Workflows["Stay permissions, confirmations, and hotel workflows"]
    Workflows --> DB[("SQLite or PostgreSQL")]
    UI <-->|Assignment and progress| Robot["MuJoCo worker"]
```

Voice, typed requests, and dashboard controls share the same [hotel API](app/api/pal/route.ts). It checks stay permissions, quotes from current stock, and records confirmed changes. The browser runs the simulator and reports delivery progress to the server.

### Tech stack

| Layer | Technology |
| --- | --- |
| Web and API | Next.js App Router, React, TypeScript, Node.js, Zod |
| Data | SQLite for the demo, optional PostgreSQL for hosted deployments |
| Voice and video | Browser speech recognition, Wispr Flow dictation, optional Sarvam, Tavus, and Daily |
| Simulation | MuJoCo WebAssembly, Web Workers, Three.js |
| Local deployment | Docker Compose |

## Running it

From the repository root, run:

```sh
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000). The demo starts in **Guest** mode for room **1002**. It requires no login, API keys, or `.env` file.

1. In **Guest**, choose **Type instead** and send `Two water bottles`. Confirm the ₹40 order and choose **Add to room bill**.
2. In **Staff → Order Queue**, select the order, assign a robot, and choose **Confirm bin loaded** once the bin opens.
3. In **Guest → My Fleet**, choose the order and select **Confirm items collected** when the robot arrives.
4. In **Guest → Room bill**, choose **Pay cash at reception**. In **Staff → Cash confirmations**, choose **Confirm cash received**.

For local development with **Node.js 22.18+**, run `npm ci` and `npm run dev`. See [`.env.example`](.env.example) for optional provider settings.

## Checks

```sh
npm run test:pal
npm run lint
npm run typecheck
```

## Repository layout

| Path | Purpose |
| --- | --- |
| [`app/`](app/) | Next.js entry point and API routes |
| [`front-desk/`](front-desk/) | Guest and staff dashboards, voice controls, and robot viewport |
| [`lib/`](lib/) | Conversation, permissions, orders, inventory, billing, and persistence |
| [`workflows/robotics/`](workflows/robotics/) | Delivery controller and physics worker |
| [`public/hotel-world/`](public/hotel-world/) | Robot and corridor models, room routes |
| [`tooling/`](tooling/) | Build helpers and browser verification |
