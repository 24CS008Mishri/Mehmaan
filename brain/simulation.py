"""Seeded operational scenarios for the canonical hotel."""
from collections import Counter
from dataclasses import dataclass
from hashlib import sha256
import json
import logging
from math import ceil
from random import Random
from typing import Literal
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

from fastapi import Depends, HTTPException, Request
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field

from .database import scoped
from .hotel_layout import CAPACITY, FLOORS, ROOM_FLOORS, ROOMS, VERSION

ENGINE = "hotel-operations-v1"
LOG = logging.getLogger(__name__)
Scenario = Literal["normal", "high-occupancy", "festival", "shortage", "reduced-staff",
                   "simultaneous-orders", "checkout-rush", "robot-unavailable"]
SERVICE_MINUTES = {"food": 12, "service": 9, "cleaning": 25}
RESTOCK_LEAD = 60
RESTOCK_LOT = 12
STOCK_RESERVE = 3


class ScenarioConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    scenario: Scenario = "normal"
    occupied_rooms: int = Field(default=14, ge=0, le=CAPACITY)
    hours: int = Field(default=8, ge=1, le=48)
    requests_per_hour: int = Field(default=10, ge=0, le=30)
    workers: int = Field(default=3, ge=0, le=12)
    inventory: int = Field(default=35, ge=0, le=1000)
    demand_multiplier: float = Field(default=1, ge=0, le=3, allow_inf_nan=False)
    robots: int = Field(default=3, ge=0, le=len(FLOORS))
    seed: int = Field(default=42, ge=0, le=2**31 - 1)


class Submission(BaseModel):
    model_config = ConfigDict(extra="forbid")
    key: UUID
    config: ScenarioConfig


@dataclass(frozen=True)
class Event:
    minute: int
    kind: str
    room: str


def workload(config):
    rng = Random(config.seed)
    rooms = list(ROOMS)
    rng.shuffle(rooms)
    initial = rooms[:config.occupied_rooms]
    scheduled = set(initial)
    minutes = config.hours * 60
    traffic = min(1, config.occupied_rooms / CAPACITY)
    events = []
    for hour in range(config.hours):
        start = 60 * hour
        departures = min(len(scheduled), 5 if config.scenario == "checkout-rush" and hour == 0 else round(2 * traffic))
        for room in rng.sample(sorted(scheduled), departures):
            events.append(Event(start, "checkout", room))
            scheduled.remove(room)
        arrivals = rng.sample(sorted(set(ROOMS) - scheduled), min(departures + (hour == 0), CAPACITY - len(scheduled)))
        for room in arrivals:
            events.append(Event(start + 30, "arrival", room))
        occupied = sorted(scheduled)
        count = round(config.requests_per_hour * config.demand_multiplier * len(occupied) / CAPACITY)
        for _ in range(count):
            minute = start + (10 if config.scenario == "simultaneous-orders" else rng.randrange(1, 60))
            events.append(Event(minute, "food" if rng.random() < .72 else "service", rng.choice(occupied)))
        scheduled.update(arrivals)
    if minutes >= 120:
        room = rng.choice(rooms)
        events.extend((Event(20, "maintenance", room), Event(95, "repair", room)))
    return initial, sorted(events, key=lambda event: event.minute)


def simulate(config, initial, events, assisted):
    horizon = config.hours * 60
    rooms = dict.fromkeys(ROOMS, "available")
    rooms.update(dict.fromkeys(initial, "occupied"))
    maintenance = set()
    arrivals = []
    pending = []
    running = []
    changes = []
    stock = config.inventory
    metrics = Counter()
    waits = []
    worker_minutes = 0
    restock_due = None
    # Both policies can order the same lot with the same lead time and one open order.
    threshold = (ceil(config.requests_per_hour * config.demand_multiplier * .72 * config.occupied_rooms / CAPACITY)
                 + STOCK_RESERVE) if assisted else 0
    remaining = iter(events)
    next_event = next(remaining, None)

    def change(minute, room, status):
        rooms[room] = status
        if room not in maintenance:
            changes.append({"minute": minute, "room": room, "status": status})

    for minute in range(horizon + 1):
        for job in running[:]:
            end, resource, task = job
            if end > minute:
                continue
            running.remove(job)
            if task.kind == "cleaning":
                change(minute, task.room, "available")
                metrics["cleaning_completed"] += 1
            else:
                metrics["completed"] += 1
                metrics["human_deliveries"] += resource == "worker" and task.kind == "food"
                metrics["robot_deliveries"] += resource != "worker"
        while next_event and next_event.minute == minute:
            task = next_event
            next_event = next(remaining, None)
            room = task.room
            if task.kind == "maintenance":
                maintenance.add(room)
                changes.append({"minute": minute, "room": room, "status": "maintenance"})
            elif task.kind == "repair":
                maintenance.discard(room)
                changes.append({"minute": minute, "room": room, "status": rooms[room]})
            elif task.kind == "checkout" and rooms[room] == "occupied":
                change(minute, room, "cleaning")
                pending.append(Event(minute, "cleaning", room))
                metrics["cleaning_tasks"] += 1
            elif task.kind == "arrival":
                arrivals.append(task)
            elif task.kind in ("food", "service"):
                metrics["requests"] += 1
                if rooms[room] != "occupied" or room in maintenance:
                    metrics["room_unavailable_requests"] += 1
                else:
                    pending.append(task)
        for arrival in arrivals[:]:
            if rooms[arrival.room] == "available" and arrival.room not in maintenance:
                change(minute, arrival.room, "occupied")
                arrivals.remove(arrival)
                metrics["admitted_arrivals"] += 1
        if restock_due == minute:
            stock += RESTOCK_LOT
            metrics["inventory_received"] += RESTOCK_LOT
            restock_due = None
        if minute == horizon:
            break
        if stock <= threshold and restock_due is None and minute + RESTOCK_LEAD <= horizon:
            restock_due = minute + RESTOCK_LEAD
            metrics["restock_orders"] += 1

        resources = [resource for _, resource, _ in running]
        free_workers = config.workers - resources.count("worker")
        # Priority clears rooms with a waiting arrival, then preserves FIFO for other work.
        waiting_rooms = {arrival.room for arrival in arrivals}
        ordered = sorted(pending, key=lambda task: task.kind != "cleaning" or task.room not in waiting_rooms) if assisted else pending[:]
        for task in ordered:
            if task.kind == "food" and not stock:
                pending.remove(task)
                metrics["stockouts"] += 1
                continue
            floor = ROOM_FLOORS[task.room]
            robot = floor["robot"]
            if task.kind == "food" and floor["index"] < config.robots and robot not in resources:
                resource = robot
            elif free_workers:
                resource = "worker"
                free_workers -= 1
            else:
                continue
            pending.remove(task)
            resources.append(resource)
            running.append((minute + SERVICE_MINUTES[task.kind], resource, task))
            if task.kind != "cleaning":
                waits.append(minute - task.minute)
            if task.kind == "food":
                stock -= 1
                metrics["inventory_used"] += 1
        worker_minutes += config.workers - free_workers

    waits.sort()
    room_status = {room: "maintenance" if room in maintenance else status for room, status in rooms.items()}
    return {
        **{key: metrics[key] for key in ("requests", "completed", "stockouts", "cleaning_tasks", "cleaning_completed",
                                         "inventory_used", "inventory_received", "restock_orders", "admitted_arrivals",
                                         "room_unavailable_requests", "human_deliveries", "robot_deliveries")},
        "unfulfilled": metrics["requests"] - metrics["completed"],
        "pending": len(pending) + len(running),
        "waiting_arrivals": len(arrivals),
        "average_wait": round(sum(waits) / len(waits), 2) if waits else None,
        "p95_wait": waits[ceil(.95 * len(waits)) - 1] if waits else None,
        "wait_samples": len(waits),
        "worker_utilization": round(worker_minutes / (horizon * config.workers), 4) if config.workers else None,
        "inventory_remaining": stock,
        "ready_rooms": sum(status == "available" for status in room_status.values()),
        "room_status": room_status,
        "timeline": changes,
        "restock_threshold": threshold,
    }


def compare(config):
    initial, events = workload(config)
    workload_json = json.dumps([(e.minute, e.kind, e.room) for e in events], separators=(",", ":"))
    return {
        "source": "simulation",
        "layout_version": VERSION,
        "workload_digest": sha256(workload_json.encode()).hexdigest(),
        "workload_events": len(events),
        "initial_rooms": dict.fromkeys(ROOMS, "available") | dict.fromkeys(initial, "occupied"),
        "assumptions": {
            "inputs": "Synthetic room demand and arrivals. No measured hotel records or model predictions.",
            "service_minutes": SERVICE_MINUTES,
            "restock": "Both policies use the same supplier. One open lot at a time. No supplier cost configured.",
            "restock_lot": RESTOCK_LOT,
            "restock_lead_minutes": RESTOCK_LEAD,
            "delivery": "One active delivery per enabled floor robot. Available workers can take overflow.",
            "wait": "Minutes to service start for started guest requests. Unserved requests are counted separately.",
            "baseline": "FIFO with compatible resources. Reorder when stock reaches zero.",
            "assisted": "Estimate next-hour food demand from scenario inputs and add three reserve units. Prioritize cleaning rooms with waiting arrivals.",
        },
        "baseline": simulate(config, initial, events, False),
        "assisted": simulate(config, initial, events, True),
    }


FIELDS = "simulation_id, scenario_configuration AS config, engine_version, status, results, created_at, ended_at"


def mount(app, authorize):
    @app.get("/simulations/latest")
    def latest(request: Request, scenario: Scenario | None = None, scope=Depends(authorize)):
        with scoped(request.app.state.pool, *scope) as db:
            row = db.execute("""SELECT simulation_id,scenario_configuration AS config,engine_version,
                results->'baseline'->'completed' AS baseline,results->'assisted'->'completed' AS assisted,
                results->'baseline'->'stockouts' AS baseline_stockouts,results->'assisted'->'stockouts' AS assisted_stockouts,
                results->'assisted'->'inventory_received' AS assisted_restock
                FROM mehmaan_core.brain_simulation_runs WHERE engine_version=%s AND status='succeeded'
                AND (%s::text IS NULL OR scenario_configuration->>'scenario'=%s)
                ORDER BY created_at DESC LIMIT 1""", (ENGINE, scenario, scenario)).fetchone()
            return {"run": row}

    @app.get("/simulations")
    def simulations(request: Request, id: UUID | None = None, scope=Depends(authorize)):
        with scoped(request.app.state.pool, *scope) as db:
            if id:
                row = db.execute(f"""SELECT {FIELDS} FROM mehmaan_core.brain_simulation_runs
                    WHERE simulation_id=%s AND engine_version=%s""", (id, ENGINE)).fetchone()
                if not row:
                    raise HTTPException(404, "Scenario run not found")
                return row
            return {"runs": db.execute("""SELECT simulation_id,scenario_configuration AS config,status,created_at
                FROM mehmaan_core.brain_simulation_runs WHERE engine_version=%s ORDER BY created_at DESC LIMIT 15""",
                (ENGINE,)).fetchall()}

    @app.post("/simulations")
    def run(request: Request, submit: Submission, scope=Depends(authorize)):
        config = submit.config.model_dump()
        run_id = uuid5(NAMESPACE_URL, f"mehmaan/core/simulation/{scope[0]}/{scope[1]}/{submit.key}")
        with scoped(request.app.state.pool, *scope) as db:
            db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,7039))", (":".join(scope),))
            old = db.execute(f"""SELECT {FIELDS} FROM mehmaan_core.brain_simulation_runs
                WHERE simulation_id=%s AND engine_version=%s""", (run_id, ENGINE)).fetchone()
            if old:
                if old["config"] != config:
                    raise HTTPException(409, "Run key already used for different inputs")
                return old
            rate = db.execute("""SELECT count(*) AS n FROM mehmaan_core.brain_simulation_runs
                WHERE engine_version=%s AND created_at>now()-interval '1 minute'""", (ENGINE,)).fetchone()["n"]
            if rate >= 12:
                raise HTTPException(429, "Scenario run limit reached. Try again in a minute.")
            db.execute("""INSERT INTO mehmaan_core.brain_simulation_runs
                (simulation_id,scope_kind,scope_id,scenario_configuration,random_seed,engine_version,status,started_at)
                VALUES (%s,%s,%s,%s,%s,%s,'running',now())""",
                (run_id, *scope, Jsonb(config), submit.config.seed, ENGINE))
            try:
                results = compare(submit.config)
                status = "succeeded"
            except Exception:
                LOG.exception("scenario_engine_failed")
                results, status = {"error": "Scenario calculation failed."}, "failed"
            row = db.execute(f"""UPDATE mehmaan_core.brain_simulation_runs SET status=%s,results=%s,ended_at=clock_timestamp()
                WHERE simulation_id=%s RETURNING {FIELDS}""", (status, Jsonb(results), run_id)).fetchone()
            if status == "succeeded":
                event = db.execute("SELECT mehmaan_core.publish_scenario_completion(%s) AS id", (run_id,)).fetchone()["id"]
                db.execute("""INSERT INTO mehmaan_core.brain_experiences
                    (experience_id,scope_kind,scope_id,source,source_event_id,learning_task,features,feature_schema_version,
                     labels,outcome,validation_status,simulation_id)
                    VALUES (%s,%s,%s,'simulation',%s,'operational_scenario',%s,1,%s,%s,'validated',%s)""",
                    (uuid4(), *scope, event, Jsonb(config), Jsonb({name: results[name]["completed"] for name in ("baseline", "assisted")}),
                     Jsonb({"eligible_for_fitting": False, "engine": ENGINE, "workload_digest": results["workload_digest"]}), run_id))
            return row
