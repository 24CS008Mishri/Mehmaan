import { digest } from './access';
import type { FleetMission, FleetUpdate } from './contracts';
import type { RecordState, Session } from './database';
import { storeReducer, type StoreState } from '../operations';

export function localFleetOwner(session: Session, request: Request) {
  const secret = request.headers.get('x-mehmaan-fleet');
  if (session.localDemo && session.fleetSession && secret && /^[a-f0-9-]{36}$/u.test(secret)) {
    return digest(`${session.fleetSession}:${secret}`);
  }
}

export function fleetMissions(state: StoreState, owner: string): FleetMission[] {
  return state.orders.flatMap(({ id, room, items, phase, assignment }) => {
    if (assignment?.owner !== owner) return [];
    return [{
      id, room, items, phase, assignment: {
        id: assignment.id, robotId: assignment.robotId, phase: assignment.phase,
        interrupted: assignment.interrupted, loadConfirmed: assignment.loadConfirmed,
        handoverConfirmed: Boolean(assignment.handedOverBy),
      },
    }];
  });
}

export function updateLocalFleet(doc: RecordState, owner: string, action?: FleetUpdate, close?: true) {
  let state = doc.state;
  if (close) {
    for (const order of fleetMissions(doc.state, owner)) state = storeReducer(state, {
      type: 'INTERRUPT_MISSION', id: order.id, missionId: order.assignment.id,
    });
  } else if (action) {
    const order = state.orders.find(({ id }) => id === action.id);
    const assignment = order?.assignment;
    const cancelled = order?.phase === 'CANCELLED';
    if (assignment?.owner === owner && assignment.id === action.missionId &&
        (action.type === 'INTERRUPT_MISSION' ||
          (assignment.loadConfirmed || action.phase === 'COLLECTING' || cancelled) &&
          (cancelled || !action.collected && !['RETURNING', 'PARKING', 'DONE', 'AT_DESK'].includes(action.phase) ||
            assignment.handedOverBy))) {
      state = storeReducer(state, action);
    }
  }
  if (state !== doc.state) { doc.state = state; doc.revision++; }
}
