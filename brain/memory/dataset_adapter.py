"""Build a bounded staff-reviewed development training fold from explicit feedback."""
from collections import Counter
import json

from ..learning.datasets import CATALOG, FEATURES

MIN_PER_LABEL = 6


def recommendation_evidence(db, scope):
    if scope[0] != "demo":
        return [], {"scope_excluded": True}
    rows = db.execute("""
        SELECT experience_id,features,labels->>'disposition' AS disposition
        FROM mehmaan_core.brain_experiences
        WHERE source='synthetic' AND learning_task='recommendation_feedback' AND validation_status='validated'
          AND outcome->'eligible_for_fitting'='true'::jsonb AND created_at>now()-interval '1 day'
        ORDER BY created_at DESC, experience_id LIMIT 150
    """).fetchall()
    groups = {}
    for row in rows:
        raw = row["features"]
        values = {key: raw[key] for key in FEATURES["recommendation"] if key in raw}
        if (set(raw) - {"schema"} != set(FEATURES["recommendation"]) or raw.get("schema") != 1
            or not isinstance(values["item"], str) or values["item"] not in CATALOG
            or row["disposition"] not in ("accepted", "rejected") or values["persona"] not in ("business", "family", "budget")
            or type(values["preferred"]) is not bool or type(values["hour"]) is not int or not 0 <= values["hour"] <= 23
            or type(values["stock"]) is not int or not 0 < values["stock"] <= 10000
            or type(values["recent_orders"]) is not int or not 0 <= values["recent_orders"] <= 10000
            or values["price"] != CATALOG[values["item"]]):
            continue
        key = json.dumps(values, sort_keys=True)
        groups.setdefault(key, []).append((row, values))
    examples = [
        {"features": values, "label": int(example["disposition"] == "accepted"), "split": "train",
         "group": "explicit-feedback:" + str(example["experience_id"]), "source": "synthetic"}
        for group in groups.values() if len({row["disposition"] for row, _ in group}) == 1
        for example, values in group[:1]
    ]
    contradictory = sum(len(group) for group in groups.values() if len({row["disposition"] for row, _ in group}) > 1)
    return examples, {"examined": len(rows), "eligible": len(examples), "contradictory": contradictory,
        "duplicates": sum(len(group)-1 for group in groups.values() if len({row["disposition"] for row, _ in group}) == 1),
        "invalid_contract": len(rows) - sum(map(len, groups.values())), "policy": 1}


def recommendation_examples(db, scope):
    return recommendation_evidence(db, scope)[0]


def readiness(examples):
    counts = Counter(row["label"] for row in examples)
    return {"accepted": counts[1], "rejected": counts[0], "minimum_per_label": MIN_PER_LABEL,
            "ready": min(counts[1], counts[0]) >= MIN_PER_LABEL}
