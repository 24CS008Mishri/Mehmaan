import { businessDate, closedDuty, dateOffset, isOverdue, localDeadline } from '../workforce';
import { notificationLanguage, notificationLocales } from '../voice/notification-languages';
import { normalize } from '../voice/parse';
import { restrictedWorkerRequest } from './guest-authorization';
import type { Actor, Turn, TurnResult } from './contracts';
import type { Conversation, RecordState } from './database';
import { applyWorkforce, history, workerSnapshot } from './workforce';
import type { WorkforceCommand } from './workforce-validation';

function localIntent(value: string) {
  const clean = value.trim().replace(/[।.?]+$/u, '');
  if (/^(?:आज (?:मुझे |मला )?(?:क्या करना है|काय करायचे आहे)|આજે મારે શું કરવું છે)$/u.test(clean)) return 'What do I need to do today';
  if (/^(?:मेरा अगला काम क्या है|माझे पुढचे काम काय आहे|મારું આગળનું કામ શું છે)$/u.test(clean)) return 'What is my next task';
  if (/^(?:मेरी शिफ्ट शुरू करो|माझी शिफ्ट सुरू करा|મારી શિફ્ટ શરૂ કરો)$/u.test(clean)) return 'Start my shift';
  if (/^(?:मुझे ब्रेक लेना है|मी ब्रेक घेत आहे|હું બ્રેક લઈ રહ્યો છું)$/u.test(clean)) return 'Start break';
  if (/^(?:मैं वापस आ गया हूँ|मी परत आलो आहे|હું પાછો આવ્યો છું)$/u.test(clean)) return 'End break';
  if (/^(?:आजचे काम दाखवा|આજના કામ બતાવો|आज के काम दिखाओ)$/u.test(clean)) return 'What do I need to do today';
  if (/^(?:आजचे|આજના|आज के) tasks$/iu.test(clean)) return 'What do I need to do today';
  return value;
}

export function workforceTurn(doc: RecordState, actor: Extract<Actor, { role: 'worker' }>, conversation: Conversation,
  turn: Turn, interpretation?: string, now = Date.now()): TurnResult | undefined {
  if (!turn.transcript || restrictedWorkerRequest(turn.transcript)) return;
  const raw = localIntent(interpretation ?? turn.transcript).trim().replace(/[.!?।]+$/u, '');
  if (restrictedWorkerRequest(raw)) return;
  const clean = raw.toLowerCase();
  const { workerId } = actor;
  const view = workerSnapshot(doc, workerId, now);
  const reply = (spoken: string, tab = 'day', status: TurnResult['status'] = 'reply', reference?: string): TurnResult =>
    ({ spoken, status, speechLocale: 'en-IN', receipts: [], link: { tab, label: 'Open ' +
      ({ day: 'My Day', history: 'Work History', notifications: 'Notifications', queue: 'Request Queue', prepare: 'Prepare & Load' }[tab] ?? tab), reference } });
  const run = (command: WorkforceCommand, tab?: string) => {
    const result = applyWorkforce(doc, actor, command, turn.turnId, now);
    return reply(result.error ?? result.message ?? 'No change was saved.', tab, result.error ? 'failed' : 'completed');
  };
  const open = view.duties.filter(task => !closedDuty(task));
  const guest = view.requests.filter(row => row.claimedBy === workerId ||
    row.type === 'order' && row.service?.assignedTo === workerId).filter(row => !['Completed', 'Cancelled', 'On hold'].includes(row.status));
  const notices = view.notices.filter(row => !row.archivedAt).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  if (/^(?:start|begin) (?:my |the )?shift$/u.test(clean)) return run({ kind: 'shift', action: 'start' });
  if (/^(?:i am|i m|i'm) going on (?:a )?break$|^(?:start|take) (?:a |my )?break$/u.test(clean)) return run({ kind: 'shift', action: 'break' });
  if (/^(?:i am|i m|i'm) back(?: and available)?$|^(?:end|finish) (?:my )?break$/u.test(clean)) return run({ kind: 'shift', action: 'resume' });
  const end = /^(?:end|finish) (?:my )?shift(?: (?:with handover|with note)[: ]+(.+))?$/iu.exec(raw);
  if (end) return run({ kind: 'shift', action: 'end', note: end[1] });
  if (/morning briefing|end.of.shift summary|how long have i been working/u.test(clean)) return run({ kind: 'shift', action: 'review' });
  if (/what (?:work|tasks?) (?:is|are) (?:still )?unresolved|remaining (?:daily )?tasks|what do i need to do today|show my tasks today/u.test(clean)) {
    const titles = [...open.map(row => row.title), ...guest.map(row => 'guest request for Room ' + row.room)];
    return reply(titles.length ? `You have ${titles.length} open tasks. ${titles.slice(0, 6).join('; ')}.` : 'You have no open duties or guest assignments.');
  }
  if (/what(?: is|'s) my next (?:task|action)|what should i work on next/u.test(clean))
    return view.next ? reply(`${view.next.title}. ${view.next.reason}.`, view.next.tab, 'reply', view.next.id) :
      reply('No actionable work right now.');
  if (/how many (?:tasks|duties) have i completed today/u.test(clean)) {
    const data = history(doc, workerId, view.date, view.date, 0);
    const duties = Object.values(doc.workforce?.duties ?? {}).filter(row => row.worker === workerId && row.completedAt &&
      businessDate(row.completedAt, view.zone) === view.date).length;
    return reply(`You completed ${duties} duties and ${data.metrics.completed} guest collections today.`);
  }
  if (/overdue (?:tasks|duties)/u.test(clean)) {
    const overdue = [...open.filter(row => isOverdue(row, now)).map(row => row.title),
      ...guest.filter(row => row.type === 'order' && row.service?.breachedAt).map(row => 'Room ' + row.room)];
    return reply(overdue.length ? `Overdue work: ${overdue.slice(0, 8).join('; ')}.` : 'You have no overdue work.');
  }
  if (/what did i complete yesterday|show my work from last week/u.test(clean)) {
    const yesterday = clean.includes('yesterday');
    const to = dateOffset(view.date, -1);
    const from = yesterday ? to : dateOffset(view.date, -7);
    const result = history(doc, workerId, from, to, 0);
    const completed = Object.values(doc.workforce?.duties ?? {}).filter(row => row.worker === workerId && row.completedAt &&
      businessDate(row.completedAt, view.zone) >= from && businessDate(row.completedAt, view.zone) <= to);
    return reply(`You completed ${completed.length} duties and ${result.metrics.completed} guest collections from ${from} through ${to}. ${completed.slice(0, 5).map(row => row.title).join('; ')}`, 'history');
  }
  const reminder = /^remind me at (\d{1,2})(?::([0-5]\d))?\s*(am|pm)? to (.+)$/iu.exec(raw);
  if (reminder) {
    const hour = Number(reminder[1]);
    const period = reminder[3]?.toLowerCase();
    if (period ? hour < 1 || hour > 12 : hour > 23) return reply('Give me a valid hotel-local reminder time.', 'day', 'missing');
    const time = String(period ? hour % 12 + (period === 'pm' ? 12 : 0) : hour).padStart(2, '0') + ':' + (reminder[2] ?? '00');
    let at = localDeadline(view.date, time, view.zone);
    if (Date.parse(at) <= now) at = localDeadline(dateOffset(view.date, 1), time, view.zone);
    return run({ kind: 'create', title: reminder[4].slice(0, 180), priority: 'Normal', remindAt: at });
  }
  const add = /^(?:please )?(?:add|create) (?:a |my )?(?:task|duty|to-do)\s*(?:to |called |for |[:–-] *)?(.+)$/iu.exec(raw);
  if (add) {
    if (open.some(task => task.worker === workerId && normalize(task.title) === normalize(add[1])))
      return reply('That duty is already on your list.');
    return run({ kind: 'create', title: add[1].slice(0, 180), priority: 'Normal' });
  }
  const complete = /^(?:mark |complete |finish |start )(?:the )?(.+?)(?: as (?:completed|done)| task)?$/iu.exec(raw);
  const pending = conversation.workforceChoice;
  const selection = pending && pending.expiresAt > now ? /^(?:option )?([1-9])$/u.exec(clean) : undefined;
  if (selection || complete && !/\b(?:room|order|prepar(?:e|ation|ing)|loading|delivery|shift|break)\b/u.test(clean)) {
    const status = selection && pending ? pending.status : clean.startsWith('start ') ? 'In progress' : 'Completed';
    const words = normalize(complete?.[1] ?? '').split(/\s+/u).filter(Boolean);
    const matches = open.filter(task => task.worker === workerId && (selection && pending ?
      task.id === pending.ids[Number(selection[1]) - 1] : words.length && words.every(word => normalize(task.title).includes(word))));
    if (matches.length > 1) {
      const choices = matches.slice(0, 9);
      conversation.workforceChoice = { ids: choices.map(row => row.id), status, expiresAt: now + 120_000 };
      return reply('Which duty? ' + choices.map((row, index) => `Option ${index + 1}, ${row.title}`).join('. '), 'day', 'missing');
    }
    delete conversation.workforceChoice;
    if (matches.length === 1) return run({ kind: 'status', id: matches[0].id, version: matches[0].updatedAt, status });
    return reply('I could not find an open duty matching that reference.', 'day', 'missing');
  }
  if (/^(?:enable|disable) voice notifications$/u.test(clean)) return run({ kind: 'preferences', enabled: clean.startsWith('enable') }, 'notifications');
  if (/^(?:mute|unmute) routine notifications$/u.test(clean)) return run({ kind: 'preferences', routine: clean.startsWith('unmute') }, 'notifications');
  const volume = /^set notification volume to (\d{1,3})(?: percent|%)$/u.exec(clean);
  if (volume && Number(volume[1]) <= 100) return run({ kind: 'preferences', volume: Number(volume[1]) / 100 }, 'notifications');
  const language = /^(?:change|set) notification language to (.+)$/u.exec(clean)?.[1];
  if (language) {
    const locale = notificationLocales.find(code => {
      const name = notificationLanguage(code);
      return [name.englishName, name.nativeName, code].some(value => normalize(value) === language);
    });
    if (locale) return run({ kind: 'preferences', language: locale }, 'notifications');
    return reply('Choose a supported language in Language & Notifications.', 'notifications', 'missing');
  }
  if (/repeat (?:the |my )?(?:last|latest) notification/u.test(clean))
    return reply(notices[0]?.text ?? 'You have no notifications.', 'notifications', 'reply', notices[0]?.id);
  if (/read (?:my )?(?:unread notifications|urgent notifications|instructions from reception)/u.test(clean)) {
    const rows = notices.filter(row => clean.includes('urgent') ? ['High', 'Critical'].includes(row.priority) && !row.resolvedAt :
      clean.includes('reception') ? row.category === 'Reception' : !row.readAt);
    return reply(rows.length ? rows.slice(0, 5).map(row => row.text).join(' ') : 'No matching notifications.', 'notifications');
  }
  if (/acknowledge (?:the )?(?:latest reception instruction|overdue alert)/u.test(clean)) {
    const rows = notices.filter(row => !row.acknowledgedAt && !row.resolvedAt &&
      (clean.includes('reception') ? row.category === 'Reception' : row.category === 'Deadline' && row.priority === 'High'));
    if (!rows.length) return reply('No outstanding notification matches that request.', 'notifications');
    if (rows.length > 1 && !clean.includes('latest')) return reply('There are several deadline alerts. Open Notifications to choose one.', 'notifications', 'missing');
    return run({ kind: 'notice', ids: [rows[0].id], action: 'ack' }, 'notifications');
  }
  const issue = /^(?:(?:tell|inform) reception (?:that )?|report )(.+)$/iu.exec(raw)?.[1];
  if (issue && /reception|equipment|station|robot|inventory/u.test(clean)) {
    const category = /pickup station/iu.test(issue) ? 'Pickup station' : /robot/iu.test(issue) ? 'Robot' :
      /stock|inventory/iu.test(issue) ? 'Inventory shortage' : /machine|equipment/iu.test(issue) ? 'Equipment failure' : 'Other';
    return run({ kind: 'issue', text: issue, category, priority: 'Normal' });
  }
  return undefined;
}
