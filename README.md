# Mehmaan

**A multilingual, voice-first front desk for India's small hotels.**

**VAANI** helps guests order room service, ask hotel questions, and manage their bills. **MAYA** helps Reception manage stock, guest requests, and payments. The **Worker Assistant** helps workers find requests and check delivery progress. On Ubuntu, three simulated robots deliver orders to 24 rooms across three floors.

Built for the **Scaler × Wispr Flow Hackathon** · **Small Business track**.

[Run the web demo](#running-it) · [Run the hotel and ROS 2 fleet](#authenticated-hotel-with-ros-2) · [Architecture](#architecture)

![VAANI, the Mehmaan Guest Front Desk](assets/guest-front-desk.png)

## Why

A room-service call creates work across the front desk, inventory, and billing. Staff have to check what's available, record the room and order, and pass it on for delivery. Mehmaan keeps that workflow in one place, with a guest front desk and staff dashboard that use the same records.

## What it does

| Workflow | What you can do |
| --- | --- |
| Guest · VAANI | Ask hotel or menu questions, check recorded dietary information, get suggestions within a budget, order room service, amend eligible orders, and report problems. |
| Reception · MAYA | Check guests in and out, issue one-time codes and QR invitations, review requests, receive stock, record wastage, and settle room bills. |
| Worker · Worker Assistant | Ask about the queue, preparation, and robot status. Use the dashboard to claim requests, confirm loading, and complete service work. |
| Billing and email | Add charges to a room bill, record cash at Reception, or try simulated online payment. Configure Resend to send welcome emails and itemized checkout summaries. |
| Robot delivery | Watch the recorded Room 102 trip in the web demo. In the Ubuntu hotel, follow the assigned robot live and confirm collection at the room. |

Guests and staff can speak or type. **Tap to speak** uses browser speech recognition where supported. **Use Wispr Flow** opens an editable draft for dictation. Sarvam is available as an optional speech and translation provider. [Staff dashboard preview](assets/staff-operations.png)

## Authenticated hotel with ROS 2

On the configured Ubuntu machine, run `npm run dev:hotel` from the checkout and open [Mehmaan sign-in](http://127.0.0.1:3000/login). Reception can check guests into vacant rooms reported by the ROS 2 controllers. The signed-in Worker claims the guest’s order and dispatches the Gazebo robot. The guest can follow the delivery in 3D and confirm collection. The hotel database holds the stay, order and bill throughout the trip. [Setup and walkthrough](ROS2%20Simulation/README.md#run-the-authenticated-hotel)

## Delivery simulator

In the live hotel, Reception can switch between the robots serving Rooms 101–108, 201–208 and 301–308, inspect measured LiDAR, and see each floor’s queue. Workers can follow their claimed deliveries, and guests can track their own orders. With the web app running, anyone can explore the three-floor model and play **Room 102 replay** without signing in or ordering. [Local hotel preview](http://localhost:3000/simulation/preview)

## Architecture

```mermaid
flowchart LR
    UI["Guest, Reception, and Worker dashboards"] --> API["Next.js hotel API"]
    API --> Workflows["Stay permissions, confirmations, and hotel workflows"]
    Workflows --> DB[("SQLite or PostgreSQL")]
    Workflows --> Email["Guest email outbox and Resend"]
    API <-->|Room routes, missions and telemetry| Bridge["Local ROS bridges"]
    Bridge <--> Gazebo["Three floor-local Nav2 and Gazebo Fortress instances"]
```

Voice, typed requests, and dashboard controls share the hotel API. It checks role and stay permissions, quotes from current stock, and records confirmed changes. Each local ROS bridge reports its robot’s measured pose, LiDAR, lid state, and mission progress. [Hotel API](app/api/pal/route.ts) · [Assistant workflows and provider setup](docs/pal.md)

### Tech stack

| Layer | Technology |
| --- | --- |
| Web and API | Next.js App Router, React, TypeScript, Node.js, Zod |
| Data | SQLite for the demo, optional PostgreSQL for hosted deployments |
| Voice and video | Browser speech recognition, Wispr Flow dictation, optional Sarvam, Tavus, and Daily |
| Simulation | Three.js, local ROS 2 Humble with Nav2 and Gazebo Fortress |
| Local deployment | Docker Compose |

## Running it

Install Node.js 22.18 or newer and run these commands from the repository root.

```sh
npm ci
npm run dev
```

On Windows PowerShell, use `npm.cmd ci` and `npm.cmd run dev`. Docker Compose can also run the web app.

```sh
docker compose up --build
```

Open the [landing page](http://localhost:3000) and select **Login**, or go directly to [the demo](http://localhost:3000/login). The demo starts in **Guest** mode for room **102**. It requires no login, API keys, or `.env` file.

1. In **Guest**, choose **Type instead** and send `Two 500 ml water bottles`. Confirm the ₹40 order and choose **Add to room bill**.
2. In **My Fleet**, choose **Play delivery** to watch the recorded Room 102 trip.
3. In **Guest → Room bill**, choose **Pay cash at reception**. In **Staff → Cash confirmations**, choose **Confirm cash received**.

Set `PAL_ACCESS_MODE=hotel` and configure Reception and Worker credentials to try authenticated stays without ROS. Copy the variables you need into `.env.local` for the native web app or `.env` for Docker Compose. [Environment variables](.env.example) · [Hotel sign-in and email setup](docs/pal.md#sign-in-as-a-worker-in-hotel-mode)

## MEHMAAN CORE development

Reception staff can open the Training Laboratory and Brain Evolution after starting CORE with a verified development database. The lab generates synthetic datasets, trains four model families, and records independent evaluations before staff approval. [CORE startup, evaluation results and verification](docs/brain/PHASE_02_INITIAL_LEARNING.md)

## Checks

```sh
npm run test:pal
npm run lint
npm run typecheck
npm run build
```

After building, run `npm run verify:pal` for the browser demo or `node tooling/verify-worker-flow.mjs` for authenticated check-in, Worker requests, and mocked guest email.

## Repository layout

| Path | Purpose |
| --- | --- |
| [`app/`](app/) | Next.js entry point and API routes |
| [`front-desk/`](front-desk/) | Guest, Worker and Reception dashboards and voice controls |
| [`lib/`](lib/) | Conversation, permissions, orders, inventory, billing, and persistence |
| [`workflows/robotics/`](workflows/robotics/) | Delivery state and command types |
| [ROS2 Simulation](ROS2%20Simulation/) | Hotel scene, robot, mission controller and 3D viewer |
| [`tooling/`](tooling/) | Build helpers and browser verification |

## MEHMAAN CORE local demonstration

The [team integration report](docs/brain/FINAL_TEAM_INTEGRATION_REPORT.md) records the merged workflows, local verification and owner-operated publication and deployment steps.

Use the isolated startup and verification commands to try the six CORE tabs, the seeded Digital Twin and the existing VAANI, MAYA and Worker workflows. [Final demonstration guide](docs/brain/FINAL_DEMONSTRATION_GUIDE.md)
