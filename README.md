# Mehmaan

**A multilingual, voice-first front desk for India's small hotels.**

Ask for two bottles of water, add the order to your room bill, and watch a simulated robot deliver it to your door. **VAANI** serves guests. **MAYA** helps staff run the desk, manage stock, and settle bills.

Built for the **Scaler × Wispr Flow Hackathon** · **Small Business track**.

[Run the demo](#running-it) · [Architecture](#architecture) · Live Link in submission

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

## Authenticated hotel with ROS 2

On the configured Ubuntu machine, run `npm run dev:hotel` from the checkout and open [Mehmaan locally](http://127.0.0.1:3000). Reception allocates Room 102 through the room directory. The signed-in Worker claims the guest’s order and dispatches the Gazebo robot. The guest can follow the delivery in 3D and confirm collection. The hotel database holds the stay, order and bill throughout the trip. [Setup and walkthrough](ROS2%20Simulation/README.md#run-the-authenticated-hotel)

## Delivery simulator

Open Fleet and select the robot for the ground, second or third floor. Reception can inspect measured LiDAR in Fleet. Workers can follow their claimed deliveries, and guests in Rooms 101–108, 201–208 and 301–308 can follow their own assigned robot. Anyone can explore the same scene and play a recorded delivery without signing in or creating an order at [the local preview](http://127.0.0.1:3000/simulation/preview).

## Architecture

```mermaid
flowchart LR
    UI["VAANI and MAYA dashboards"] --> API["Next.js hotel API"]
    API --> Workflows["Stay permissions, confirmations, and hotel workflows"]
    Workflows --> DB[("SQLite or PostgreSQL")]
    API <-->|Room 102 mission and pose| Bridge["Local ROS bridge"]
    Bridge <--> Gazebo["Nav2 and Gazebo Fortress"]
```

Voice, typed requests, and dashboard controls share the same [hotel API](app/api/pal/route.ts). It checks stay permissions, quotes from current stock, and records confirmed changes. For the local Room 102 route, the ROS bridge reports measured pose, lid state and mission results to the same API.

### Tech stack

| Layer | Technology |
| --- | --- |
| Web and API | Next.js App Router, React, TypeScript, Node.js, Zod |
| Data | SQLite for the demo, optional PostgreSQL for hosted deployments |
| Voice and video | Browser speech recognition, Wispr Flow dictation, optional Sarvam, Tavus, and Daily |
| Simulation | Three.js, local ROS 2 Humble with Nav2 and Gazebo Fortress |
| Local deployment | Docker Compose |

## Running it

From the repository root, run:

```sh
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000). The demo starts in **Guest** mode for room **1002**. It requires no login, API keys, or `.env` file.

1. In **Guest**, choose **Type instead** and send `Two 500 ml water bottles`. Confirm the ₹40 order and choose **Add to room bill**.
2. In **My Fleet**, play the ground-floor delivery recording. The local ROS launch above enables live deliveries to all three supported room ranges through the claiming Worker.
3. In **Guest → Room bill**, choose **Pay cash at reception**. In **Staff → Cash confirmations**, choose **Confirm cash received**.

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
| [`front-desk/`](front-desk/) | Guest, Worker and Reception dashboards and voice controls |
| [`lib/`](lib/) | Conversation, permissions, orders, inventory, billing, and persistence |
| [`workflows/robotics/`](workflows/robotics/) | Delivery state and command types |
| [ROS2 Simulation](ROS2%20Simulation/) | Hotel scene, robot, mission controller and 3D viewer |
| [`tooling/`](tooling/) | Build helpers and browser verification |
