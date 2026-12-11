"""Phase 1 feature contracts and evidence rules. No inferred labels."""
from dataclasses import dataclass


@dataclass(frozen=True)
class Experience:
    task: str
    features: dict
    labels: dict | None = None
    status: str = "pending"


# Unwired families have explicit reserved contracts. Promotion requires genuine
# correction, recommendation feedback, measured duration, or labeled outcomes.
FEATURES_V1 = {
    "multilingual_intent": ("authorized_turn",),
    "guest_recommendation": ("available_option_count",),
    "inventory_demand": ("units", "movement"),
    "robot_eta": ("mission_stage", "measured_duration_seconds"),
    "dispatch_optimization": ("mission_stage",),
    "anomaly_detection": ("mission_stage",),
}


def extract(event):
    name = event["event_type"]
    payload = event["redacted_payload"]
    units = payload.get("units")
    if type(units) is not int or not 0 <= units <= 99_999_999:
        return None
    if name == "inventory.consumed" and units > 0:
        return Experience("inventory_demand", {"units": units, "movement": "consumed"},
                          {"observed_consumed_units": units}, "validated")
    if name == "turn.received":
        return Experience("multilingual_intent", {"authorized_turn": True})
    if name == "mission.completed":
        return Experience("robot_eta", {"mission_stage": "completed"})
    if name == "mission.assigned":
        return Experience("dispatch_optimization", {"mission_stage": "assigned"})
    if name == "mission.interrupted":
        return Experience("anomaly_detection", {"mission_stage": "interrupted"})
    return None
