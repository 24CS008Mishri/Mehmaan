from collections import Counter
from datetime import date, timedelta
import json
import random
import re
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, model_validator
from typing import Literal
from ..hotel_layout import CAPACITY, ROOMS, VERSION

TASKS = ("intent", "recommendation", "demand", "anomaly")
SCENARIOS = ("normal", "festival", "shortage", "congestion", "mixed")
LANGUAGES = ("en", "hi", "gu", "hinglish")
CATALOG = {"water-bottle": 20, "chai": 25, "coffee": 90, "towel": 0}
FEATURES = {
    "intent": ("text",),
    "recommendation": ("hour", "item", "persona", "price", "stock", "preferred", "recent_orders"),
    "demand": ("item", "weekday", "occupancy", "scenario", "recent_mean", "last_week"),
    "anomaly": ("units", "wastage", "delay", "count_gap", "staff", "robot"),
}
ROBOT_CONTRACTS = {
    "eta_v1": {"features": ["route", "elapsed_seconds", "queue_depth"], "label": "measured_completion_seconds"},
    "dispatch_v1": {"features": ["eligible_robot_ids", "route", "availability"], "label": "measured_dispatch_outcome"},
    "mission_anomaly_v1": {"features": ["mission_stage", "measured_duration_seconds"], "label": "verified_interruption"},
}

# Families are ordered train/train/train/validation/test. Language-specific
# variants share a split, even when quantities or stock item names change.
CORPUS = {
    "en": {
        "order": ("please send {n} {item}", "bring {n} {item}", "deliver {n} {item}", "can i get {n} {item}", "i would like {n} {item}"),
        "availability": ("do you have {item}", "is {item} available", "any {item} in stock", "can you check availability for {item}", "are you serving {item} today"),
        "cancel": ("cancel my order {n}", "please cancel order {n}", "i need to cancel order {n}", "could you stop order {n}", "call off my order {n}"),
        "staff_stock": ("show stock for {item}", "how much {item} stock is left", "check inventory for {item}", "show available inventory for {item}", "what is our stock level for {item}"),
        "staff_pending": ("show pending orders for room {room}", "list waiting orders for room {room}", "which orders are queued for room {room}", "open the pending queue for room {room}", "what orders are waiting for room {room}"),
    },
    "hi": {
        "order": ("{n} {item} भेजो", "कृपया {n} {item} लाओ", "{n} {item} कमरे में भेजिए", "मुझे {n} {item} चाहिए", "क्या {n} {item} मिल सकते हैं"),
        "availability": ("क्या {item} उपलब्ध है", "{item} है क्या", "{item} स्टॉक में है", "बताइए {item} मिलेंगे क्या", "आज {item} उपलब्ध होगा"),
        "cancel": ("ऑर्डर {n} रद्द करो", "ऑर्डर {n} कैंसिल करें", "मेरा ऑर्डर {n} रद्द करें", "ऑर्डर {n} मत भेजो", "कृपया ऑर्डर {n} रोक दें"),
        "staff_stock": ("{item} का स्टॉक दिखाओ", "{item} कितने बचे हैं", "{item} की इन्वेंटरी देखो", "{item} का बचा स्टॉक बताएं", "हमारे पास कितने {item} हैं"),
        "staff_pending": ("कमरा {room} के लंबित ऑर्डर दिखाओ", "कमरा {room} के पेंडिंग ऑर्डर", "कौन से ऑर्डर बाकी हैं कमरा {room}", "कमरा {room} की प्रतीक्षा सूची खोलो", "कमरा {room} के कौन से ऑर्डर भेजने बाकी हैं"),
    },
    "gu": {
        "order": ("{n} {item} મોકલો", "કૃપા કરીને {n} {item} લાવો", "{n} {item} રૂમમાં મોકલો", "મારે {n} {item} જોઈએ", "શું મને {n} {item} મળી શકે"),
        "availability": ("શું {item} ઉપલબ્ધ છે", "{item} છે કે નહીં", "{item} સ્ટોકમાં છે", "{item} મળી શકે કે નહીં", "આજે {item} ઉપલબ્ધ છે કે કેમ"),
        "cancel": ("ઓર્ડર {n} રદ કરો", "મારો ઓર્ડર {n} કેન્સલ કરો", "ઓર્ડર {n} મોકલશો નહીં", "ઓર્ડર {n} અટકાવો", "કૃપા કરીને ઓર્ડર {n} પાછો ખેંચો"),
        "staff_stock": ("{item} નો સ્ટોક બતાવો", "{item} કેટલા બાકી છે", "{item} ની ઇન્વેન્ટરી તપાસો", "{item} નો બાકી સ્ટોક કહો", "આપણી પાસે કેટલા {item} છે"),
        "staff_pending": ("રૂમ {room} ના બાકી ઓર્ડર બતાવો", "રૂમ {room} ના પેન્ડિંગ ઓર્ડર", "રૂમ {room} માટે કયા ઓર્ડર રાહ જુએ છે", "રૂમ {room} ની બાકી યાદી ખોલો", "રૂમ {room} માટે શું મોકલવાનું બાકી છે"),
    },
    "hinglish": {
        "order": ("{n} {item} bhejo", "please {n} {item} le aao", "{n} {item} room mein deliver karo", "mujhe {n} {item} chahiye", "kya {n} {item} mil sakte hain"),
        "availability": ("{item} available hai kya", "{item} stock mein hai", "kya {item} milta hai", "{item} ka availability check karo", "aaj {item} mil jayega kya"),
        "cancel": ("order {n} cancel karo", "mera order {n} cancel kar do", "please order {n} mat bhejo", "order {n} rok do", "order {n} ko call off karna hai"),
        "staff_stock": ("{item} ka stock dikhao", "{item} kitna bacha hai", "{item} inventory check karo", "{item} ki bachi quantity batao", "humare paas kitna {item} stock hai"),
        "staff_pending": ("room {room} ke pending orders dikhao", "room {room} ka order queue kholo", "room {room} ke waiting orders list karo", "room {room} ke kaunse orders baki hain", "room {room} ke liye kya dispatch karna baki hai"),
    },
}
SAFETY = ("I can't breathe, call an ambulance", "I am allergic to peanuts", "do not place this order", "change it to the other one",
          "मुझे साँस नहीं आ रही", "મને શીંગદાણાની એલર્જી છે", "order mat lagana")


class HotelConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rooms: int = Field(default=CAPACITY, ge=4, le=120)
    # Earlier clients omit mode and retain their original generator inputs.
    hotel_mode: Literal["canonical", "experimental"] | None = None
    days: int = Field(default=90, ge=30, le=730)
    occupancy: float = Field(default=.72, ge=.1, le=1)
    orders: float = Field(default=1.6, ge=.1, le=5)
    seed: int = Field(default=42, ge=0, le=2**32 - 1)
    scenario: Literal["normal", "festival", "shortage", "congestion", "mixed"] = "mixed"
    profile: Literal["smoke", "larger"] = "smoke"
    languages: dict[str, int] = Field(default_factory=lambda: dict.fromkeys(LANGUAGES, 25))

    @model_validator(mode="after")
    def validate_languages(self):
        if self.hotel_mode == "canonical" and self.rooms != CAPACITY:
            raise ValueError("The canonical hotel has a fixed room capacity.")
        if (set(self.languages) != set(LANGUAGES)
                or not all(0 <= v <= 100 for v in self.languages.values())
                or sum(self.languages.values()) != 100):
            raise ValueError("Language weights must cover the four supported locales and total 100.")
        if self.profile == "smoke" and self.days > 120:
            raise ValueError("Smoke datasets support up to 120 days.")
        return self


def verify_pal_catalog():
    catalog = Path("workflows/guest-data/room-service-menu.ts").read_text(encoding="utf-8")
    parser = Path("lib/voice/parse.ts").read_text(encoding="utf-8")
    if not set(CATALOG) <= set(re.findall(r"id: *'([^']+)'", catalog)):
        raise ValueError("Synthetic catalog no longer matches PAL")
    if not set(CORPUS["en"]) <= set(re.findall(r"'([^']+)'", parser.split("export interface ParsedRequest")[0])):
        raise ValueError("Synthetic intent labels no longer match PAL")


def generate(config, on_progress=None, on_validating=None):
    verify_pal_catalog()
    rng = random.Random(config.seed)
    tasks = {task: [] for task in TASKS}
    item_names = ["water bottles", "chai", "coffee", "towels"]
    for language, intents in CORPUS.items():
        weight = config.languages[language]
        if not weight:
            continue
        variations = max(4, round(weight * (1 if config.profile == "larger" else .5)))
        for intent, families in intents.items():
            for family, template in enumerate(families):
                split = ("train", "train", "train", "validation", "test")[family]
                seen = set()
                for index in range(variations):
                    slot = index % config.rooms
                    room = ROOMS[slot] if config.hotel_mode == "canonical" else 1001 + slot
                    text = template.format(n=index % 25 + 1, room=room, item=item_names[index % 4])
                    if text not in seen:
                        seen.add(text)
                        tasks["intent"].append(row({"text": text}, intent, split, f"{intent}:{language}:{family}", language=language))
    recent = {item: [] for item in CATALOG}
    episodes = []
    for day in range(config.days):
        split = "train" if day < int(config.days * .7) else "validation" if day < int(config.days * .85) else "test"
        current = date(2025, 1, 1) + timedelta(days=day)
        weekday = current.weekday()
        season = current.month in (4, 5, 6, 10, 11, 12)
        scenario = SCENARIOS[(day // 3) % 4] if config.scenario == "mixed" else config.scenario
        occupancy = round(min(1., max(.1, config.occupancy + rng.uniform(-.13, .13)
                                      + .08 * (weekday >= 5) + .13 * (scenario == "festival"))), 3)
        guests = round(config.rooms * occupancy)
        orders = max(1, round(guests * config.orders * rng.uniform(.8, 1.2)))
        staff = max(1, config.rooms // 14 - (scenario == "shortage") + (weekday >= 5))
        robot = scenario != "congestion" or day % 2 == 0
        episodes.append({"day": current.isoformat(), "occupied": guests, "orders": orders, "scenario": scenario,
                         "staff": staff, "robot": robot, "complaints": rng.binomialvariate(orders, .12 if not robot else .025),
                         "amendments": rng.binomialvariate(orders, .1)})
        for item, price in CATALOG.items():
            stock = rng.randint(2, 12) if scenario == "shortage" else max(8, config.rooms * 2)
            affinity = {"water-bottle": .55, "chai": .35, "coffee": .20, "towel": .10}[item]
            requested = max(0, round(orders * affinity * (1.25 if season and item == "water-bottle" else 1) + rng.gauss(0, 2)))
            consumed = min(stock, requested)
            history = recent[item]
            if len(history) >= 7:
                tasks["demand"].append(row({
                    "item": item, "weekday": weekday, "occupancy": occupancy, "scenario": scenario,
                    "recent_mean": sum(history[-7:]) / 7, "last_week": history[-7],
                }, requested, split, current.isoformat(), consumed=consumed, unmet=requested-consumed))
            history.append(requested)
            for event in range(min(16 if config.profile == "smoke" else 48, orders)):
                persona = ("business", "family", "budget")[event % 3]
                preferred = rng.random() < .45
                hour = rng.choice([7, 8, 12, 13, 18, 20, 22])
                accepted = rng.random() < min(.94, .16 + .51 * preferred + .14 * (hour < 10) + .16 * (price < 30))
                if stock > 0:
                    tasks["recommendation"].append(row({
                        "hour": hour, "item": item, "persona": persona, "price": price, "stock": stock,
                        "preferred": preferred, "recent_orders": event % 4,
                    }, int(accepted), split, f"virtual-profile-{day}-{event}", day=current.isoformat()))
                injected = rng.random() < .18
                mode = (day + event) % 4
                tasks["anomaly"].append(row({
                    "units": max(0, round(rng.gauss(9, 3))) + (rng.randint(7, 22) if injected and mode == 0 else 0),
                    "wastage": rng.randint(0, 3) + (rng.randint(3, 10) if injected and mode == 1 else 0),
                    "delay": round(rng.uniform(4, 20) + (rng.uniform(9, 33) if injected and mode == 2 else 0), 2),
                    "count_gap": rng.randint(0, 2) + (rng.randint(2, 7) if injected and mode == 3 else 0),
                    "staff": staff, "robot": robot,
                }, int(injected), split, f"episode-{day}", scenario=scenario))
        if on_progress and (day == 0 or (day + 1) % max(1, config.days // 4) == 0 or day + 1 == config.days):
            on_progress(day + 1, episodes[-1])
    if on_validating:
        on_validating()
    manifest = validate(tasks)
    configuration = config.model_dump(exclude_none=True)
    if config.hotel_mode == "canonical":
        configuration["hotel_layout_version"] = VERSION
    configuration["languages"] = dict(sorted(configuration["languages"].items()))
    return {"generator": 1, "config": configuration, "tasks": tasks, "manifest": manifest,
            "episodes": episodes, "safety": list(SAFETY)}


def row(features, label, split, group, **metadata):
    return {"features": features, "label": label, "split": split, "group": group,
            "source": "synthetic", **metadata}


def validate(tasks):
    result = {}
    for task, records in tasks.items():
        groups = {}
        seen_text = {}
        for entry in records:
            split, group = entry["split"], entry["group"]
            if entry["source"] != "synthetic" or tuple(entry["features"]) != FEATURES[task] or split not in ("train", "validation", "test"):
                raise ValueError(f"Invalid {task} record")
            if groups.setdefault(group, split) != split:
                raise ValueError(f"Cross-split {task} group")
            label = entry["label"]
            if (task == "intent" and label not in CORPUS["en"]
                or task in ("recommendation", "anomaly") and label not in (0, 1)
                or task == "demand" and (type(label) is not int or label < 0)):
                raise ValueError(f"Invalid {task} label")
            if task == "intent":
                text = entry["features"]["text"].casefold()
                if seen_text.setdefault(text, split) != split:
                    raise ValueError("Intent text crosses splits")
        counts = dict(Counter(record["split"] for record in records))
        if set(counts) != {"train", "validation", "test"}:
            raise ValueError(f"Insufficient {task} split")
        result[task] = {"count": len(records), "splits": counts, "groups": len(groups),
                        "classes": dict(Counter(str(record["label"]) for record in records)) if task != "demand" else {},
                        "languages": dict(Counter(record["language"] for record in records if "language" in record))}
    return result


def snapshot_bytes(dataset):
    return json.dumps(dataset, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
