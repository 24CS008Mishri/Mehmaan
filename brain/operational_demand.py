"""Explicit shadow forecast over gateway-validated PAL inventory evidence."""
from datetime import date
from hashlib import sha256
import json
from time import perf_counter
from typing import Literal
from uuid import NAMESPACE_URL, uuid5

from fastapi import Depends, HTTPException, Request
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field
from threadpoolctl import threadpool_limits

from .database import scoped
from .learning.registry import checked_input
from .learning.storage import load_model


class Forecast(BaseModel):
    model_config = ConfigDict(extra='forbid')
    date: date
    item: str
    occupancy: float = Field(ge=0.1, le=1)
    scenario: Literal['normal', 'festival', 'shortage', 'congestion', 'mixed']
    observations: list[int] = Field(min_length=7, max_length=7)
    allocated_today: int = Field(ge=0)
    usable: int = Field(ge=0)
    reserve: int = Field(ge=0)


def mount(app, authorize):
    @app.get('/operations/models')
    def models(request: Request, scope=Depends(authorize)):
        if scope != ('hotel', 'hotel'):
            raise HTTPException(403, 'Hotel scope required')
        with scoped(request.app.state.pool, *scope) as db:
            active = db.execute("""SELECT * FROM mehmaan_core.brain_models
                WHERE status='active' AND model_task IN ('demand','anomaly') ORDER BY model_task""").fetchall()
            predictions = db.execute("""SELECT p.prediction_id AS id,p.model_version AS version,p.created_at AS time,
                    p.input_features->>'item' AS item,p.predicted_output AS output
                FROM mehmaan_core.brain_predictions p WHERE p.predicted_output->>'mode'='shadow'
                ORDER BY p.created_at DESC LIMIT 12""").fetchall()
        status = []
        for model in active:
            try:
                load_model(model)
                available = True
            except (OSError, ValueError, ImportError):
                available = False
            status.append({'task': model['model_task'], 'version': model['version'], 'available': available})
        return {'models': status, 'predictions': predictions}

    @app.post('/operations/demand')
    def demand(body: Forecast, request: Request, scope=Depends(authorize)):
        if scope != ('hotel', 'hotel'):
            raise HTTPException(403, 'Hotel scope required')
        if any(n < 0 or n > 10000 for n in body.observations):
            raise HTTPException(422, 'Allocation count falls outside the feature contract')
        baseline = sum(body.observations) / 7
        try:
            features = checked_input('demand', {'item': body.item, 'weekday': body.date.weekday(),
                'occupancy': body.occupancy, 'scenario': body.scenario,
                'recent_mean': baseline, 'last_week': body.observations[0]})
        except ValueError as error:
            raise HTTPException(422, 'Incompatible demand features') from error
        with scoped(request.app.state.pool, *scope) as db:
            model = db.execute("""SELECT * FROM mehmaan_core.brain_models
                WHERE model_task='demand' AND status='active'""").fetchone()
            if not model:
                return {'fallback': 'No approved demand model is active in this hotel scope.'}
            try:
                bundle = load_model(model)
            except (OSError, ValueError, ImportError):
                return {'fallback': 'The active demand artifact is unavailable or incompatible.'}
            started = perf_counter()
            with threadpool_limits(limits=1):
                expected = round(float(bundle['estimator'].predict([features])[0]), 2)
            latency = (perf_counter() - started) * 1000
            key = json.dumps([body.model_dump(mode='json'), str(model['model_id']), model['version']], sort_keys=True)
            identifier = uuid5(NAMESPACE_URL, 'mehmaan:hotel:demand-shadow:' + key)
            remaining = max(0, expected - body.allocated_today)
            output = {'prediction': expected, 'baseline': baseline, 'mode': 'shadow', 'remaining_allocations': remaining,
                      'observation': 'recorded allocations', 'target_date': body.date.isoformat()}
            saved = db.execute("""INSERT INTO mehmaan_core.brain_predictions
                (prediction_id,scope_kind,scope_id,source,model_id,model_version,input_features,eligible_options,predicted_output,baseline_output,inference_ms)
                VALUES (%s,%s,%s,'real',%s,%s,%s,'[]',%s,%s,%s) ON CONFLICT (prediction_id) DO NOTHING RETURNING prediction_id""",
                (identifier, *scope, model['model_id'], model['version'], Jsonb({'schema': 1, **features,
                    'coverage_days': 7, 'occupancy_source': 'Reception estimate', 'scenario_source': 'Reception classification'}),
                    Jsonb(output), Jsonb({'value': baseline, 'version': 1}), latency)).fetchone()
            if saved:
                events = ['demand.predicted']
                if remaining > body.usable:
                    events.append('inventory.shortage_predicted')
                if remaining + body.reserve > body.usable:
                    events.append('inventory.restock_recommended')
                for name in events:
                    event_key = sha256(f'{identifier}:{name}'.encode()).hexdigest()
                    db.execute('SELECT mehmaan_core.publish_operations_event(%s,%s,%s)', (name, identifier, event_key))
            return {**output, 'id': identifier, 'modelId': model['model_id'], 'version': model['version']}
