# Mehmaan PALs

Both roles submit the same turn contract to `POST /api/pal`. The transaction loads the authenticated actor, the current hotel state, and that session’s pending instruction. It either reads, asks for details, proposes a change, or commits an explicitly confirmed proposal. The response contains the exact reply to speak and any action receipts. Dashboard buttons call the same endpoint with the manual action contract and use the same authorization and reducer.

## Run the free demo

Use Node 22.18 or newer. In PowerShell, from the repository root:

```powershell
npm.cmd ci
$env:PAL_MODE = 'demo'
npm.cmd run dev -- --hostname 127.0.0.1
```

Open `http://127.0.0.1:3000` (or the port Next reports). A fresh browser opens directly to the Guest Front Desk for the current stay in room 1002. Place an order, switch to **Staff**, assign and load it in **Order Queue**, then switch immediately to **Guest** and open **My Fleet**. The same MuJoCo worker keeps moving the robot while you switch roles and navigate the app. The guest can confirm collection and see **Delivered** while the robot returns. Each switch starts a fresh role conversation and keeps hotel records in the shared database. A full page reload or close ends that page’s workers, and Staff can use the saved status to recover an interrupted delivery.

Each browser starts with its own server-side sample hotel. The session cookie preserves orders, inventory and the ledger across refreshes. Guest and Staff share that hotel in the same browser. A separate browser profile starts with fresh sample data.

The local server uses SQLite at `.mehmaan/pal.sqlite`. Vercel requires a pooled PostgreSQL connection in the project?s Production environment as `PAL_DATABASE_URL`. The backend initializes the per-demo table automatically. Set `PAL_MODE=live` only if you want the explicit Tavus start controls.

## Sign in as a Worker in hotel mode

Set `PAL_ACCESS_MODE=hotel` and configure `PAL_RECEPTION_PASSWORD` in the server environment. Give each worker a unique username and generate an individual password and hash privately.

Reception issues a one-time guest code and QR from **Rooms**. Guests can enter the code, scan the QR, or open the copied sign-in link. Scanning the QR or opening the link fills in the same code. The guest confirms sign-in to redeem it. Use the room directory to filter by occupancy, open a room’s account, or confirm checkout.

QR codes open a dedicated guest sign-in page. A browser with an existing session can redeem a fresh invite for a different stay. An expired or used invite gives a sign-in error. Set `PAL_GUEST_APP_URL=https://mehmaan-seven.vercel.app` to use the hosted address when the issuer and hosted app share the same `PAL_DATABASE_URL`. Invites backed by local SQLite use Reception’s address. Enable `PAL_ACCESS_MODE=hotel` on Vercel for hosted guest sign-in and deploy the guest sign-in page there.

Each check-in creates a new stay ID. Mehmaan stores room charges, payments, orders, and service requests under that ID. Reception can find current and previous stays in **Accounting**. Local hotel data is stored in `.mehmaan/pal.sqlite` by default. When `PAL_DATABASE_URL` is configured, the app stores hotel data in PostgreSQL.

### Guest email

Create a Resend API key and verify the domain of the address you will send from. Set `RESEND_API_KEY` and `PAL_EMAIL_FROM` in the server environment. For example, set `PAL_EMAIL_FROM` to `Mehmaan <stays@your-domain.example>` using your verified domain. Set the same variables on Vercel when using the hosted app. The guest invitation has to point to a hotel-mode address guests can reach, backed by the database that issued the code.

Reception enters the guest’s email during check-in. Mehmaan queues a welcome email with an inline QR image, the one-time code, and the guest sign-in link. Checkout queues a thank-you email with itemized charges, payments, and the final balance in the message body. **Rooms → Guest emails** shows delivery status and lets Reception retry failed messages. Transient failures retry while Reception is open. A stay created before email collection can still check out, and Reception can add its email when issuing another guest code.

```powershell
node -e "const crypto = require('node:crypto'); const password = crypto.randomBytes(32).toString('base64url'); console.log({ password, hash: crypto.createHash('sha256').update(password).digest('hex') })"
```

Give the generated password to the worker. Set `PAL_WORKER_ACCOUNTS` to a JSON object that maps each lowercase username to their generated hash, then restart the server. For Docker Compose, put the same variables in its `.env` file. Choose **Worker sign-in** on the hotel sign-in screen. A worker can claim a request in **Request Queue**, see its details in **Prepare & Load**, and complete service requests there.

For a delivery, select a ready robot in **Prepare & Load**. After the simulator opens the bin, confirm loading to send it. The guest tracks the delivery and confirms collection when the robot opens its bin at the room. Reception and Workers can see the return progress, and the robot becomes available when it parks at the desk. Keep the assigning Worker tab open while the simulator is running. If the tab disconnects or a worker reports a robot problem, the assignment is held for recovery in **Fleet & Deliveries**.

Robot delivery runs in the MuJoCo simulator. It requires a waypoint path in `public/hotel-world/room-routes.json` for each destination room. Rooms can still receive bookings and service requests while their robot route is unavailable.

Open **Assistant** in the Worker dashboard to ask by microphone or text. Try “What requests are waiting?”, “What do I need to load for room 1002?”, “Which robots are available?”, or “Which deliveries need attention?” If a room has several matching orders, use the order reference in the follow-up. The assistant reads the Worker dashboard’s request and fleet data. Workers use the dashboard controls to change requests or operate robots.

## Verification

```powershell
npm.cmd run test:pal
npm.cmd run build
npm.cmd run verify:pal
node tooling/verify-worker-flow.mjs
npm.cmd run verify:talk
npm.cmd run lint
npm.cmd run typecheck
```

The browser test starts a separate production server with a fresh SQLite database, keys filled with sentinels, and demo enabled. It checks ongoing motion after a switch to Guest, concurrent deliveries, room scoping, and a single dispatch per mission. It blocks Tavus/Daily requests in the browser and the server and fails on attempted access. It uses installed Chrome or `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. Port 3014 is the default and can be set with `PAL_TEST_PORT`. The parity and outage tests replace provider fetches in process. They never use an actual Tavus account.

`verify:talk` uses mocked microphone recordings, speech responses, and Wispr draft input against the real authenticated order and inventory routes. It also runs with video configured and blocks provider traffic to verify that audio-only use never starts a video call.

## Talk to VAANI or MAYA

Set `SARVAM_API_KEY` in the server’s `.env.local` and restart the app. Leave **Auto-detect speech** selected or choose a language. Tap the microphone once, speak, and pause. Mehmaan sends the final transcript at the end of a turn. It waits longer for an incomplete phrase and briefly for a pending confirmation. The microphone closes during playback and reopens after the reply. Use **Stop speaking** to interrupt playback or **End conversation** to stop the microphone and playback. **Use manual mode** preserves **Done speaking**. **Use Wispr Flow** and **Type instead** open an editable draft that submits with **Send**.

| Languages | Recognition | Text and understanding | Sarvam audio |
| --- | --- | --- | --- |
| Indian English, Hindi, Gujarati, Hinglish | Saaras v4. Hinglish uses Hindi with code mixing. | Local templates and catalog rules | Bulbul v4 Flash |
| Bengali, Kannada, Malayalam, Marathi, Odia, Punjabi, Tamil, Telugu | Saaras v4 | Sarvam Translate and the same catalog rules | Bulbul v3 |
| Assamese, Bodo, Dogri, Konkani, Kashmiri, Maithili, Manipuri, Nepali, Sanskrit, Santali, Sindhi, Urdu | Saaras v4 | Sarvam Translate and the same catalog rules | Localized on screen. **Use English audio** is available when the localized reply has an English source. |

The active locale map is in `lib/voice/languages.ts`. Auto-detection uses the first sufficiently confident, substantive turn. Manually chosen languages stay fixed. Use an explicit affirmative or **Confirm** to approve a draft. **Replay reply** plays the saved answer without another write. Without a Sarvam key, browser speech is used where available. Optional `GROQ_API_KEY` and `GROQ_MODEL` provide bounded interpretation for ambiguous requests. Stock, amounts, permissions and confirmation stay on the hotel backend.

The app uses [Saaras REST](https://docs.sarvam.ai/api-reference/speech-to-text/transcribe) for one finalized recording per ordinary turn and browser recognition for provisional captions. A final browser transcript can recover a failed Sarvam turn. Sarvam supports [streaming speech recognition](https://docs.sarvam.ai/api-reference/speech-to-text/transcribe/ws), which would require a credential-safe relay for this browser deployment. Audio playback currently uses completed MP3 responses. The documented [Bulbul language codes](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/how-to/set-the-language) and [Sarvam Translate coverage](https://docs.sarvam.ai/api/api-guides-tutorials/models/sarvam-translate) are broader than the locales tested with physical speech.

`npm.cmd run verify:talk` prints mocked Chrome median and p95 values for end detection, final transcription, PAL response, synthesis to playback, and end of speech to playback. The response also reports interpretation, business processing, and localization via `Server-Timing`. Fixtures cover the locale map, not provider or laptop performance. There is no comparable pre-change or live-provider recording.

For explicit build-time blocking in PowerShell:

```powershell
$env:PAL_MODE = 'demo'
$env:TAVUS_GUEST_API_KEY = 'guest-sentinel'
$env:TAVUS_STAFF_API_KEY = 'staff-sentinel'
$env:TAVUS_GUEST_PAL_ID = 'guest-sentinel'
$env:TAVUS_STAFF_PAL_ID = 'staff-sentinel'
$env:NODE_OPTIONS = '--require=./tooling/block-pal-network.cjs'
npm.cmd run build
Remove-Item Env:NODE_OPTIONS
```

## Test captions locally

Open `http://127.0.0.1:3001` if using the running local server, or use the port printed by Next. Tap **Tap to speak** once and allow microphone access. Say “I want…”, pause for four seconds, then finish “two water bottles.” After the quote, say “Actually, make it three,” wait for the revised price, then say “Yes.” Ask “What did I just order?” and check that the reply says three bottles. **You said** shows the finalized transcript. **Earlier captions** shows the original quote and correction. Find the single order in **My orders**. It waits for a payment choice before Staff can dispatch it. **Tavus face** stays visible and disabled.

Live previews use browser recognition where available. The final transcript appears when the turn ends. In manual mode, press **Done speaking** to finish the turn.

## Tavus configuration

For a local video review, set `$env:PAL_MODE = 'live'` in the PowerShell session before running `npm.cmd run dev -- --hostname 127.0.0.1 --port 3002`. Open `http://127.0.0.1:3002/`. In the Guest Front Desk, click **Start video call** under **VAANI**. In Staff Operations, the same control appears under **MAYA**. Open Guest in a regular browser window and Staff in a private window if you want separate role sessions side by side. Each call begins only when its own start button is clicked.

The browser verification uses a separate build and saves desktop and mobile screenshots under `.mehmaan/live-review`.

```powershell
$env:MEHMAAN_MOCK_VIDEO_BUILD = '1'
npm.cmd run build
Remove-Item Env:MEHMAAN_MOCK_VIDEO_BUILD
npm.cmd run verify:live
```

Switching roles ends the previous live session, clears its pending voice confirmation and leaves the new role idle. Calls have a short start cooldown, a five-minute cap and a provider timeout for empty rooms.

If startup fails, the action panel shows the failing stage and any HTTP status. **App authorization** covers the local session and start limits. **Tavus PAL lookup** and **Tavus session creation** identify server-side provider failures. **Browser join** identifies a failure after the server created a room. If the panel offers **Retry room cleanup**, use it to close the previous room before starting another call.

Mehmaan uses [Tavus Echo Mode](https://docs.tavus.io/sections/conversational-video-interface/echo-mode) and sends backend replies using [Echo interaction events](https://docs.tavus.io/sections/event-schemas/conversation-echo). The browser supplies the same manually finished transcript in both modes. Tavus text echo goes directly to TTS, so the backend determines the text but the provider determines pronunciation, timing, and whether the user hears it. Private rooms use the [documented Daily join flow](https://docs.tavus.io/sections/integrations/embedding-cvi) with the meeting token and call URL. The Daily client loads only after a live session starts. Test join, audio playback, pronunciation and cleanup with your accounts. Application-level isolation does not establish independent Tavus billing allowances. Confirm those separately in your Tavus accounts. The optional Groq fallback supplies an inventory intent only. It cannot commit a write or generate a final success message.

## Guest instructions and evaluation

Accept requests for the signed-in stay. Use the live menu for quantities and prices and the property guide for hotel information. Offer available items when a selection is unavailable. Quote before creating or amending an order. Report the committed order or complaint reference separately. Use the payment screen for immediate simulated online payment. Redirect unrelated questions to hotel services.

| Manual workflow | PAL example | Verification |
| --- | --- | --- |
| Menu, quotes and orders | “Send two burgers.” → confirm the ₹100 order | API and two-browser smoke |
| Amend, cancel and track | “Change my order to three coffees”, “Cancel my order”, “Where’s my order?” | Unpaid unassigned orders can be edited. Guest billing remains attached to the stay. |
| Report a service fault | “Send two towels and the AC is leaking.” | API and browser confirm separate order and request receipts |
| Property guide and locale | “चेकआउट का समय क्या है?”, “વાઈફાઈ શું છે?” | Existing localized guide and parser logic |
| Balance, room charge and cash request | “Add the order to my room bill”, “Pay cash at reception” | API and browser verify cash stays pending until reception receives it |
| Immediate or folio online payment, checkout | “Pay now”, “Can I check out?”, “Complete checkout” | Payment link uses the existing explicit demo payment sheet |
| Room privacy | “Show my bill for room 2013” from room 1002 | API and browser reject the request |

## Staff instructions and evaluation

### Assignment by voice

In **MAYA**, say “Assign first order to the robot one of room 1002.” The prompt asks whether to assign room 1002’s first waiting order to Robot 1. The preview shows the items and exact order reference. Say “Actually, use robot two” to revise the robot while retaining the order, or say “yes” to confirm the current preview. Confirm loading separately in **Order Queue** or **Fleet**.

| Manual activity | Example spoken request | Shared operation | Verification |
| --- | --- | --- | --- |
| Choose an eligible order and robot | “Give robot two the second waiting order for room one zero zero two.” | Queue eligibility, creation time, and order ID tie-breaker | Endpoint tests include another room’s older order and a payment-blocked order |
| Assign the selected order | “Yes” after reviewing the assignment preview | `ASSIGN_ORDER` | Endpoint replay and stale-order and busy-robot tests |
| Confirm loading | “Load order for room 1002” after the bin opens | `CONFIRM_LOAD` | Browser smoke checks loading before the guest sees movement |

Read the current stock, order or ledger. Confirm every write with the actual quantity or amount first. Require a named item, room, or order when multiple records qualify. Acknowledging loading or cash requires a staff session. Keep replies short. Redirect unrelated questions to hotel operations.

| Manual workflow | PAL example | Verification |
| --- | --- | --- |
| Create and edit stock entries | “Add burger in stock with price 50 rupees and quantity 50”, “Rename Burger to House Burger”, “Set unit for House Burger to piece” | Create, corrections, missing fields, replay and transport parity tested |
| Receive, correct, waste and reprice | “Add 20 cups of chai”, “Chai ka stock 20 kar do because I counted the shelf”, “Record two damaged water bottles”, “Set chai price to 35 rupees” | Inventory parser and reducer regressions |
| Archive, restore, pause, resume, delete | “Archive Burger”, “Restore Burger”, “Pause Burger”, “Delete unused Burger” | Shared reducer enforces revision and unused-item deletion |
| Queue and Fleet | “Which orders are waiting?”, “Assign order for room 1002 to robot 1”, “Load order for room 1002”, “Release order for room 1002”, “Handover for room 1002” | Browser assignment, PAL loading confirmation and guest tracker |
| Requests | “Show complaints”, “Resolve request for room 1002” | Shared request records. Provide the ticket ID if the room has several open requests. |
| Cash and accounting | “Confirm cash received for room 1002”, “What does room 1002 still owe?” | API verifies PAL cash and replay. Browser verifies manual cash and guest ledger. |
| Stay turnover and simulator recovery | Accounting and Fleet buttons | Kept as explicit dashboard controls |

The offline parser supports multilingual menu aliases, hotel questions, and examples such as “Naya item masala burger add karo price pachaas rupaye stock bees”, “कमरा 1002 में दो तौलिये भेजिए”, and “રૂમ 1002 માં પાણી મોકલો”. Some specialized staff command patterns and operational reply templates are in English. Both adapters share those same coverage limits. In a local demo tab, Staff and Guest subscribe to the same running MuJoCo worker for an assignment. Guests in a separate browser see only their assigned robot’s latest server-reported position.
