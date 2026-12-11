# Intelligent Workforce Orchestration

Worker sign-in opens **My Day**. The other tabs are **Request Queue**, **Prepare & Load**, **Fleet & Deliveries**, **Completed**, **Notifications**, **Performance**, **Work History**, and **Assistant**. Reception opens **Workforce** from its navigation. The Food & Beverage and Housekeeping accounts use independent duties, shifts, notification preferences, and histories.

## Persistence and deployment

The hotel continues to use `PAL_DATABASE_URL` for PostgreSQL or the existing SQLite fallback. Workforce schema version 1 adds a `workforce` object to the hotel state document. The first normal hotel write initializes it inside the current transaction. It preserves existing document properties, orders, ledger data, sessions, and service timestamps. Deploy the application using the existing connection. There is no separate SQL migration to execute.

| Logical records | Stored data and integrity |
| --- | --- |
| Shifts | Worker, department, business date, UTC times, breaks, summary, handover references, and Reception acknowledgement. Only one active shift per worker under the hotel write lock. |
| Duties | Owner, source, schedule, shift and source references, subtasks, notes, status history, timestamps, and an update version. Department duties use first valid claim. Recurring keys include worker, template, and business date. |
| Templates | Department, enabled flag, scheduled weekdays, local due time, priority, instructions, and subtasks. Existing occurrences retain their original fields. |
| Notifications | Stable worker-scoped event keys, UTC creation and lifecycle times, source references, and playback leases. Reading or acknowledging an event changes the event only. |
| Service observations | One record per observed worker assignment, with original department task references, stage timestamps, reported delays, and release time on reassignment. Guest fulfillment uses the original order and robot records. |
| Preferences and audit | Per-worker speech settings, availability transitions, operational issues, and successful command identifiers for mutation retries. |

The existing PostgreSQL primary key and row-level write lock serialize hotel writes. SQLite uses `BEGIN IMMEDIATE`. Business keys are unique within the serialized document. History is paginated by the API in 25-record pages. The current document storage reads the hotel row before filtering, so pagination limits response size and rendering work. Keep the existing database backup and deploy procedures.

Configure `PAL_HOTEL_TIMEZONE` if necessary. It defaults to `Asia/Kolkata`. Shift history uses the shift’s start business date, even for an overnight shift. Active shifts receive a new checklist at the next business date. Unfinished duties remain available in My Day with their original dates and identifiers. Completion events use the local date of completion. All clock times stored by the service are UTC. Recurrence currently supports selected weekdays.

Staff and worker endpoints use the existing cookie and session validation. Worker authorization comes from the session and the configured account. Reception can view workforce records across departments. Private messages and preferences are scoped to the account. Guest, billing, fleet, and collection transitions remain in their current handlers.

## Notifications and deadlines

The hotel write path and the Node deadline monitor reconcile existing assignments, deadline timestamps, service ticket urgency, delivery stages, and duty reminder times. Leave a Node process running to evaluate deadlines without an open browser. A deployment that suspends its Node process needs an external scheduling trigger. The app polls its authorized data about every 1.5 seconds.

The service reuses acceptance and fulfillment deadlines recorded by service orchestration. The fulfillment warning occurs at 80% and the overdue condition at 100%. `PAL_WORKFORCE_REMINDER_MINUTES` sets the cooldown, with a 15-minute default. Reminder keys include the condition and cooldown interval. Resolution closes outstanding conditions while retaining their history. Acceptance and escalation acknowledgement do not complete a guest task or adjust its deadline.

Notifications can be delivered, announced, read, acknowledged, resolved, or archived independently. The hotel records a successful announcement after the browser reports playback completion. Worker tabs share a database-backed speech lease. Playback is serialized on each dashboard, with critical notices first and a pause while the Worker Assistant is recording, transcribing, or replying. Same-origin tabs exchange Assistant activity through BroadcastChannel.

On first sign-in, **My Day** offers a shortcut to **Notifications → Language & Notifications**. Choose a language, preview the sample, set **Automatic voice notifications** and **Translated text notifications** independently, then select **Save preferences**. Reopen the same panel to edit the preference. An account without a configured preference uses English (India). The selected language, configured flag, text toggle, and update timestamp live alongside the existing per-account voice settings in the hotel JSON document. Existing entries receive defaults on read and persist the fields on their next explicit preference write. A previously saved non-default language counts as configured.

English, Hindi, and Gujarati use built-in operational templates. Other locales use Sarvam Translate for templates and catalog names as needed. Choose the instruction language when sending a free-form Reception message. Translation is limited to presentation and uses the original text if translation fails or alters protected identifiers. The same notices remain visible and actionable when text translation or audio is disabled.

With the existing SARVAM_API_KEY configured, Bulbul speaks English, Hindi, Gujarati, Marathi, Bengali, Kannada, Malayalam, Punjabi, Tamil, Telugu, and Odia. Urdu and the remaining configured translation locales use right-to-left or left-to-right text as appropriate and can use an installed browser voice if available. Select **Preview voice notification**, **Replay**, or **Enable voice notifications** to activate playback in the current browser. The dashboard displays playback errors while keeping the notice visible.

To demonstrate the mixed workflow, sign in to separate worker sessions, save Hindi for Food & Beverage and Gujarati for Housekeeping, then check a guest into a supported room. In VAANI, request **दोन कॉफी आणि एक टॉवेल पाठवा.** Confirm the order and charge it to the room. Each worker should receive the same room number and only their items. Open the associated task through its notice, use the Worker Assistant or dashboard controls, then check status through MAYA. With the robot integration running, confirm collection in the guest session and check the completion update. The guest dashboard uses the locale from the latest guest turn for this update, with English as the fallback when a completion template is unavailable.

Run the isolated Chromium workflow with `node tooling/verify-workforce.mjs --dev` for mocked audio or `node --env-file=.env tooling/verify-workforce.mjs --dev --real-audio` for configured Sarvam audio. The browser harness uses temporary worker credentials and its own SQLite database.

## Daily operations

1. Workers sign in and select **Start shift** to create an active shift, get a briefing, and load their recurring duties. Use **Start break** and **End break** to record breaks. Breaks block new managed guest assignments. Existing accepted orders retain their owners.
2. **My Day** shows assigned guest tasks, suggested next work, deadlines, active delivery dependencies, and routine and Reception duties. Guest task controls open the existing queue or preparation screen. Personal duties can be edited or cancelled. Completing a duty with subtasks requires each subtask to be checked. A completed routine duty can be reopened.
3. Reception uses **Workforce** to issue instructions or create a duty for a worker or department. Workers in the selected department may claim an unassigned department duty when available. Reception can see whether an instruction or handover was acknowledged and can record issue resolution.
4. Use **Review shift** to see actual totals before ending. When open guest assignments, duties, or issues remain, enter a handover note. The recorded handover references those records for Reception review. Accepted guest orders retain their assignment and robot reservation.
5. **Work History** supports Today, Yesterday, Last 7 days, Last 30 days, and custom dates. **Performance** uses the same range. Older assignments may have fewer measurable stages when their timestamps predate the workforce deployment.

**Recommended next action** uses emergency and high-priority tickets, overdue and approaching guest deadlines, robot loading readiness, actionable guest work, and eligible standalone duties. Within a priority level the earliest deadline and creation time break ties. Blocked, payment-dependent, unavailable, and completed work is excluded. Completing a personal or routine duty never changes a guest order.

## Assistant examples

| Intent | Example |
| --- | --- |
| Shift | “Start my shift”, “Start break”, “End break”, “Give me my end-of-shift summary”, “End my shift with handover: follow up on the inventory check” |
| Daily work | “What do I need to do today?”, “What is my next task?”, “Add a task to check beverage inventory”, “Mark beverage inventory check as completed” |
| Timed reminder | “Remind me at 5 PM to clean the counter.” The next occurrence of that hotel-local time is used. |
| Notifications | “Read my unread notifications”, “Repeat the last notification”, “Mute routine notifications”, “Set notification volume to 50 percent” |
| Reception | “Tell Reception that the coffee machine is not working”, “Read my instructions from Reception”, “Acknowledge the latest Reception instruction” |
| Guest and robot | “Accept the order for Room 104”, “Start preparing the order for Room 104”, “Where should I load for Room 104?”, “Confirm loading for Room 104” |

Workforce commands use the same domain handlers as dashboard actions. When several duties match an action, the Assistant offers numbered choices. Typed Hindi, Marathi, Gujarati, and code-mixed daily-work queries have local forms. Additional translated commands use the existing language service when configured. Recognition, translated audio, and microphone behavior depend on the browser and provider.

## Performance and delay attribution

Assignments and acceptances use their own recorded dates. Collections and cancellations use the event date. Worker statistics count original department deliveries individually. Guest billing continues to count the parent order once. Preparation time is measured from preparation start to preparation complete. Acceptance time is measured from assignment to acceptance. Fulfillment time is measured from actionable creation to collection. On-time rate uses collected tasks with measured deadlines. Routine completion is calculated for scheduled instances in the range. Shift totals assign an overnight shift’s duration to its start date. Availability totals clip recorded Available, Busy, and Offline intervals to the selected range.

Robot wait, room navigation, and collection wait are derived separately when their start and end observations are available. Missing observations are omitted from averages. Recorded delays do not extend deadlines. Robot and guest waiting times are displayed separately from worker preparation.

## Verification

```powershell
node node_modules/vitest/vitest.mjs run --pool=threads --maxWorkers=2
node node_modules/typescript/bin/tsc --noEmit --incremental false
npm.cmd run lint
npm.cmd run build
node tooling/verify-workforce.mjs
node tooling/verify-worker-flow.mjs
```

The workforce browser scenario starts a temporary local hotel using SQLite, two independent worker accounts, Reception, and a guest. It tests checklists, messages and acknowledgements, a paid mixed order, mocked notification speech, Assistant commands, preparation, and restart persistence. The orchestration suite also uses synthetic ROS telemetry to exercise load prerequisites, guest collection, separate floor reservations, and docking. Use the [ROS setup guide](ROS2%20Simulation/README.md) to verify actual Nav2 and Gazebo behavior in an environment running the robot bridge. Use a browser with a real audio output and microphone for audible playback and recognition verification.

For a manual walkthrough, start the configured hotel, sign in to each worker account in its own browser profile, and start each shift. Check in a guest in Reception, then request “Send two coffees and two sandwiches and two towels” in the guest Assistant. Confirm the order and add the charge to the room. Open both workers’ My Day views, enable speech, and accept and prepare each task. Follow the linked simulation and wait for a verified open bin before confirming loading. Complete collection through the guest’s delivery view. Use an isolated installation and a shorter `PAL_SERVICE_SLA_SCALE` to inspect the warning and trial escalation. Assign an amenities duty from Reception, acknowledge it as the housekeeping worker, and reopen both sessions to review persistence. End each shift using a handover note if there is unfinished work.

## Current limits

The workforce state uses the existing serialized hotel document. Large installations should measure document growth and monitor lock and polling latency. Some service telemetry can be absent on older records. Historical availability and reassignment intervals can only be measured after the workforce monitor starts observing them. New workers who have never used shifts retain the previous availability behavior, and ending a recorded shift marks the worker Offline. A handover is recorded for Reception review and does not automatically reassign a live delivery. Background push delivery is outside the current polling architecture. Hardware audio and live robot behavior need environment-specific verification.
