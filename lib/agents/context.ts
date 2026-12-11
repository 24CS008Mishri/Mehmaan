import type { FloorId } from '../hotel/layout';
import type { Actor } from '../pal/contracts';
import type { Conversation } from '../pal/database';

export type Focus =
  | { topic: 'inventory'; items: string[]; forecast: boolean }
  | { topic: 'housekeeping'; floor?: FloorId; pendingOnly: boolean; mine?: boolean;
      tasks: { id: string; version: string }[] };

export type AgentContext = {
  schema: 1;
  revision: number;
  scope: string;
  focus?: Focus;
  expiresAt: number;
};

export function beginAgentTurn(conversation: Conversation, actor: Actor, now: number, reset: boolean) {
  // The conversation is already keyed by the authenticated PAL session. Room also
  // binds any room-specific focus to the current location of a stay.
  const scope = JSON.stringify(actor.role === 'worker' ? [actor.role, actor.id, actor.workerId] :
    [actor.role, actor.id, actor.stayId, actor.room]);
  const previous = conversation.agentContext;
  const focus = !reset && previous?.schema === 1 && previous.scope === scope && previous.expiresAt > now
    ? previous.focus : undefined;
  const current: AgentContext = { schema: 1, revision: (previous?.revision ?? 0) + 1, scope,
    expiresAt: now + 5 * 60_000 };
  conversation.agentContext = current;
  return { focus, remember(next: Focus) { current.focus = next; } };
}

export type AgentTurn = ReturnType<typeof beginAgentTurn>;
