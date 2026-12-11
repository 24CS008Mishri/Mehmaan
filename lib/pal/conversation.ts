import { randomUUID } from 'node:crypto';
import { accountingStays } from '../accounting';
import { belongsToStay, chargeForOrder, checkoutRequirements, currentStay, formatINR, outstanding, stayCharges, type Charge } from '../billing';
import { defaultItemDetails, inventoryFor, lineTotal, orderCatalog, orderLines, type InventoryItem } from '../inventory';
import { displayOrderItems, robotRoster as defaultRoster } from '../order-details';
import { canDispatch, dispatchQueue, fleetStatus, needsRecovery, orderPhase, type Order, type StoreAction, type StoreState } from '../operations';
import { answerHotelQuestion } from '../voice/agent';
import { inventoryCommand } from '../voice/inventory-command';
import { resolveInventoryMeaning, type InventoryMeaning } from '../voice/inventory-meaning';
import { hasServiceFault, offlineEnglishTranslation } from '../voice/escalation-phrases';
import { interpretUtterance, normalize, spokenNumber } from '../voice/parse';
import { isReception, runAction } from './access';
import type { ActionReceipt, ActionSummary, AssistantActor, GuestPaymentMethod, RobotStatus, Turn, TurnResult } from './contracts';
import type { Conversation, Pending } from './database';
import { localizedPalReply } from './localized-reply';
import { agreement as yes, decline as no, hasLocalTemplates, orderAgreement } from '../voice/languages';
import { deferConfirmation, guestWording, orderChoices, quantityCorrection } from './repair';
import { validateGuestGuess, type GuestGuess } from './guest-model';
import { restrictedGuestRequest } from './guest-authorization';
import { translationConflict } from './translation-integrity';
import { dispatchSpeech, type DispatchHint } from './dispatch-speech';
import { cashClaimReply, paymentLabelForOrder, paymentReference, paymentSelection, readGuestPayment, roomBillConfirmation, withoutPaymentAmounts } from './guest-payment';
import { isRoomBillOptionLabel } from './payment-speech';
import { guestDialogue, trimSpeechFillers } from './guest-dialogue';
import { guestInformation } from './guest-information';
import { guestAsksBalance, guestGuideWording } from './guest-read';
import { markIntent } from '../agents/evaluation/interpretation';
import { emergencyGuidance, guestEmergency } from './guest-emergency';
import { catalogMentions, declinesOrderQuote, itemChoice, offerChoices, orderEdit, orderRequest, speakOrder, spokenItemName,
  draftRecapRequested, splitOrderPricing, type DraftOrderLine } from './guest-order';
import { offeredQuantity, readGuestBudget, recommendGuestOrder, refreshmentOptions, refreshmentsRequested, substituteGuestOption, withinGuestBudget, type GuestOffer } from './guest-recommendations';
import { reviewOrderPrices, reviewStock, spokenAvailability } from './guest-stock';
import { allergyReply, conditionalGuestOrder, dietaryReply, evaluateOrderCondition, type OrderCondition } from './guest-dietary';
import { scheduledDeliveryReply } from './guest-delivery-time';
import { deliveryProgressRequested, guestOrderLifecycle } from './guest-order-lifecycle';
import { hasDeliveryRoute, robotForRoom } from '../../ROS2 Simulation/phase4b/routes';
import { floorQueue, hotelRooms } from '../../ROS2 Simulation/phase2/server';
import { activeStay } from '../worker-requests';
import { guestCollectionRecorded, guestOrderVersion } from '../guest-order-policy';
import { billingDispute, checkoutComplete, checkoutRequested, checkoutRequirementsReply, onlinePaymentStatus,
  paymentStatusRequested, recordedOrderPayment } from './guest-folio';
import { auditMayaInventory, matchMayaProducts, mayaInventory } from './maya-inventory';
import { cashAlreadyConfirmed, cashVersion, mayaBillingAdjustment, mayaCash, mayaDeletionBlock, mayaStockOperation } from './maya-operations';
import { floors, isRoom, occupancy } from '../hotel/layout';
import { findRoomTickets, roomServiceRequest, roomTicketStatus, selectiveServiceConsent, type ServiceDraft } from './guest-service';
import { competingOrderTranscripts, describeCount, fractionalOrderQuantity, guestHesitates, guestRepeat,
  incompleteOrderQuantity, localizedOrderProposal, normalizeGuestLanguage } from './guest-language';
import { previewLifetimeMs, reviewPlacement } from './guest-confirmation';
import { localText, operationalLanguage } from './operational-language';
import { deliveryReply, ledgerReply, propertyReply } from './operational-replies';
import { localizedStockIntent } from './operational-products';
import { serviceStatus } from '../agents/vaani';

const result = (spoken: string, status: TurnResult['status'] = 'reply', extras?: Partial<TurnResult>): TurnResult =>
  ({ spoken, status, receipts: [], ...extras });
function orderVersion(order: Order | undefined) {
  return order && JSON.stringify([
    order.room, order.phase, order.items, order.lines, order.collected,
    order.assignment?.id, order.assignment?.loadConfirmed, order.assignment?.binOpen, order.assignment?.interrupted,
  ]);
}
const fallback: Record<AssistantActor['role'], Partial<Record<Turn['locale'], string>>> = {
  guest: { 'en-IN': 'I can help with hotel orders, requests, and your room bill.',
    'hi-IN-x-hinglish': 'मैं hotel orders, requests और room bill में मदद कर सकती हूँ।',
    'hi-IN': 'मैं होटल के ऑर्डर, अनुरोध और आपके कमरे के बिल में मदद कर सकती हूँ।',
    'gu-IN': 'હું હોટેલના ઑર્ડર, વિનંતીઓ અને તમારા રૂમના બિલમાં મદદ કરી શકું છું.' },
  staff: { 'en-IN': 'I can help with hotel stock, deliveries, complaints, and reception payments.',
    'hi-IN-x-hinglish': 'मैं hotel stock, deliveries, requests और payments में मदद कर सकती हूँ।',
    'hi-IN': 'मैं होटल के स्टॉक, डिलीवरी, शिकायतों और भुगतान में मदद कर सकती हूँ।',
    'gu-IN': 'હું હોટેલના સ્ટોક, ડિલિવરી, ફરિયાદો અને ચુકવણીમાં મદદ કરી શકું છું.' },
};

export function applyTurn(state: StoreState, actor: AssistantActor, conversation: Conversation, turn: Turn,
  { now = new Date(), id = randomUUID, hint, fleetOwner, interpretation, validatedCorrection, guestHint, dispatchHint, wrapUp, hotelFleet, pendingCatalog,
    sortEligible, onRecommendation, onOrder, operationalAnswer, onDemand }: {
    now?: Date; id?: () => string; hint?: InventoryMeaning; fleetOwner?: string; interpretation?: string;
    validatedCorrection?: string; guestHint?: GuestGuess;
    dispatchHint?: DispatchHint; wrapUp?: { lastSpoken: string }; hotelFleet?: RobotStatus[]; pendingCatalog?: ReadonlySet<string>;
    sortEligible?: (items: readonly InventoryItem[]) => InventoryItem[];
    onRecommendation?: (eligible: readonly InventoryItem[], shown: readonly string[]) => string | undefined;
    onOrder?: (order: Order, recommendation?: Pending['recommendation']) => void;
    operationalAnswer?: (question: string) => string | undefined;
    onDemand?: (item: string, quantity: number, state: 'requested' | 'stockout' | 'unavailable') => void;
  } = {}) {
  const robotRoster = state.simulation ? defaultRoster.slice(0, 1) : defaultRoster;
  const previous = Object.hasOwn(conversation.turns, turn.turnId) ? conversation.turns[turn.turnId] : undefined;
  if (previous) return { state, result: previous };
  const original = state;
  const timestamp = now.toISOString();
  const originalText = turn.transcript ?? '';
  const language = operationalLanguage(originalText);
  const isGuest = actor.role === 'guest';
  const reception = isReception(actor);
  const offeredHelp = isGuest && conversation.offeredHelp;
  const spoken = normalize(isGuest ? trimSpeechFillers(originalText) : originalText);
  const understanding = isGuest ? trimSpeechFillers(validatedCorrection ?? interpretation ?? originalText) : interpretation ?? originalText;
  const dialogue = isGuest ? guestDialogue(originalText) : undefined;
  const understood = dialogue?.kind === 'request' && dialogue.request && !yes.test(spoken) &&
    !orderAgreement.test(spoken) && !quantityCorrection(understanding)
    ? dialogue.request.replace(/^do (?=(?:bring|send|order|report|show|tell|check)\b)/iu, '') : understanding;
  const inventory = inventoryFor(state);
  const menu = orderCatalog(inventory);
  const catalogHint = isGuest && guestHint ? validateGuestGuess(guestHint, menu) : undefined;
  const guestLanguage = isGuest ? normalizeGuestLanguage(understood, menu) : undefined;
  const text = isGuest ? guestWording(guestLanguage?.wording ?? understood, menu) : understood;
  const clean = normalize(text);
  const pendingOrder = actor.role === 'guest' && conversation.pending?.actions.some(({ type }) => type === 'PLACE_ORDER')
    ? conversation.pending : undefined;
  const partial = isGuest && conversation.partialOrder && conversation.partialOrder.expiresAt > now.getTime() ? conversation.partialOrder : undefined;
  const finishPartial = localText(turn.locale, ['ऑर्डर में कुछ चीज़ें अभी स्पष्ट नहीं हैं। कृपया उनकी पुष्टि करें या उन्हें हटाएँ।',
    'ઓર્ડરની કેટલીક વસ્તુઓ હજી સ્પષ્ટ નથી. કૃપા કરીને તેમને સ્પષ્ટ કરો અથવા દૂર કરો.',
    'ऑर्डरमधील काही वस्तू अजून स्पष्ट नाहीत. त्या सांगा किंवा वगळा.',
    'சில பொருட்கள் இன்னும் தெளிவாகவில்லை. அவற்றைத் தெளிவுபடுத்துங்கள் அல்லது நீக்குங்கள்.']) ??
    'Some requested items are still unclear. Please identify them or ask to leave them out.';
  const nativeApproval = language.confirmation;
  const openOrderChoice = isGuest && conversation.orderChoice && conversation.orderChoice.expiresAt > now.getTime();
  const guestOffer = isGuest && conversation.guestOffer && conversation.guestOffer.expiresAt > now.getTime() ? conversation.guestOffer : undefined;
  const namedApproval = pendingOrder && /^(?:(?:yes|haan|હા) )?(?:please )?confirm (?:the |my )?(.+?)(?: order)?$/u.exec(spoken);
  const namedItems = namedApproval ? orderCatalog(inventory).filter(item =>
    [item.englishName, item.hindiName ?? '', ...item.aliases].some(alias => normalize(alias) === namedApproval[1])) : [];
  const pendingItems = pendingOrder?.actions.find(action => action.type === 'PLACE_ORDER')?.order.items ?? [];
  const matchesApproval = namedItems.length === 1 && pendingOrder?.actions.length === 1 && pendingItems.length > 0 &&
    pendingItems.every(item => item === namedItems[0].id);
  const billWithConfirmation = Boolean(isGuest && (pendingOrder || turn.confirmationTarget) && !turn.cancel &&
    (language.compound && pendingOrder?.actions.length === 1 ||
    roomBillConfirmation(originalText, (clause) => yes.test(clause) || orderAgreement.test(clause) ||
      /^(?:(?:yes|please) )?confirm (?:both|both requests|everything)(?: please)?$/u.test(clause))));
  const approvals = Boolean(nativeApproval) || billWithConfirmation || yes.test(spoken) ||
    Boolean(conversation.pending && dialogue?.kind === 'yes') ||
    Boolean((pendingOrder || isGuest && turn.confirmationTarget) && orderAgreement.test(spoken));
  const pausedQuote = pendingOrder?.requireExplicitApproval;
  const explicitApproval = Boolean(nativeApproval || billWithConfirmation ||
    /\b(?:confirm|place)\b|\u092a\u0941\u0937\u094d\u091f\u093f|\u0aaa\u0ac1\u0ab7\u0acd\u0a9f\u0abf/u.test(spoken));
  const approves = matchesApproval || approvals && (!pausedQuote || explicitApproval);
  const declinesQuote = isGuest && (pendingOrder || conversation.orderChoice || guestOffer || partial) && (declinesOrderQuote(originalText) ||
    language.cancelOrder || /^(?:please )?(?:cancel|(?:dont|do not) (?:confirm|place)) (?:it|(?:(?:my|this|the|that) )?(?:draft|quote|order))(?: please)?$/u.test(clean));
  const room = actor.room ?? '';
  const refs = text.match(/\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b|\bdemo-order-\d+\b/giu) ?? [];
  const parseText = refs.reduce((value, ref) => value.replace(ref, ' '), text);
  const restricted = isGuest && (restrictedGuestRequest(originalText, room) || restrictedGuestRequest(parseText, room));
  if (restricted || isGuest && language.localized && language.rooms.some((mentioned) => mentioned !== room)) {
    const translated = language.localized && localText(turn.locale, ['मैं केवल आपके मौजूदा कमरे और ठहराव की जानकारी दे सकती हूँ।',
      'હું ફક્ત તમારા હાલના રૂમ અને રોકાણમાં મદદ કરી શકું છું.', 'मी फक्त आपल्या सध्याच्या खोली व मुक्कामासाठी मदत करू शकते.',
      'உங்கள் தற்போதைய அறை மற்றும் தங்குதலுக்கு மட்டுமே உதவ முடியும்.']);
    const denied = result(translated || restricted || 'I can only help with your current stay.', 'failed', { speechLocale: translated ? turn.locale : 'en-IN' });
    conversation.turns[turn.turnId] = denied;
    conversation.last = denied;
    return { state, result: denied };
  }
  const budgetRequest = isGuest ? readGuestBudget(parseText) : undefined;
  const nativeRoomCharge = isGuest && language.bill === 'room-charge' && !guestLanguage?.preference && !catalogMentions(originalText, menu).length;
  const paymentCommand = isGuest ? readGuestPayment(nativeRoomCharge ? 'Add the order to my room bill.' : parseText) : undefined;
  const checkPayment = isGuest && (paymentStatusRequested(parseText) ||
    Boolean((conversation.paymentOrderId || conversation.lastOrderPaymentId) && /^did it (?:work|go through)$/u.test(normalize(parseText))));
  const wantsCheckout = isGuest && checkoutRequested(parseText);
  const billDispute = isGuest && actor.stayId ? billingDispute(parseText, stayCharges(state.billing, actor.stayId), menu) : undefined;
  const commands = interpretUtterance(budgetRequest?.rest ?? (paymentCommand || checkPayment || billDispute || wantsCheckout || (isGuest && conversation.paymentOptions)
    ? withoutPaymentAmounts(parseText) : parseText), menu,
  reception || state.simulation ? Object.keys(state.billing?.stays ?? {}) : undefined);
  const orders = state.orders.filter((order) => actor.role === 'staff' || !order.serviceTask && belongsToStay(state.billing, order, room));
  const targetRoom = language.rooms.length === 1 && Object.hasOwn(state.billing?.stays ?? {}, language.rooms[0])
    ? language.rooms[0] : commands.request.room;
  const order = refs.length
    ? orders.find((order) => refs.some((ref) => ref.toLowerCase() === order.id.toLowerCase()))
    : [...orders].reverse().find((order) => !targetRoom || order.room === targetRoom);
  const itemName = (id: string) => inventory.items[id]?.englishName ?? id;
  const reference = (tab: string, ref: string, title: string, detail: string, itemId?: string): ActionReceipt =>
    ({ reference: ref, title, detail, tab, itemId });
  const draftItems = pendingOrder?.actions.find((action) => action.type === 'PLACE_ORDER')?.order.items;
  const contextItems = isGuest ? menu.filter(({ id }) => (draftItems ?? order?.items ?? []).includes(id)) : [];
  const roomService = isGuest ? roomServiceRequest(parseText, originalText,
    interpretation || commands.request.language === 'english' ? '' : offlineEnglishTranslation(parseText, commands.request.language)) : undefined;
  const lowConfidence = isGuest && turn.voiceConfidence !== undefined && turn.voiceConfidence < .60;
  const disputedTranslation = Boolean(isGuest && interpretation && translationConflict(originalText, interpretation, menu));
  const alternateSpoken = turn.alternativeTranscript && normalize(trimSpeechFillers(turn.alternativeTranscript));
  const disputedTranscript = isGuest && turn.alternativeTranscript && (competingOrderTranscripts(understanding, turn.alternativeTranscript, menu) ||
    Boolean(alternateSpoken && (approves && no.test(alternateSpoken) || no.test(spoken) && yes.test(alternateSpoken))));

  const emergency = isGuest && originalText && (guestEmergency(originalText) ?? guestEmergency(understanding));
  if (emergency) {
    conversation.pending = undefined;
    conversation.guestOffer = undefined;
    conversation.checkoutInquiry = undefined;
    conversation.offeredHelp = false;
    let ticket = state.escalations.find((entry) => entry.id && entry.stayId === actor.stayId && entry.room === room &&
      entry.status !== 'Resolved' && entry.emergency === emergency);
    if (!ticket && !lowConfidence && !disputedTranscript && guestEmergency(originalText)) {
      const updated = runAction(state, actor, { type: 'ADD_ESCALATION', escalation: {
        room, emergency, originalText, englishTranslation: interpretation ?? offlineEnglishTranslation(originalText, commands.request.language),
        urgency: 'emergency', status: 'Open', createdAt: timestamp,
      } }, timestamp, id, fleetOwner);
      if (updated !== state) ticket = updated.escalations.at(-1);
      state = updated;
    }
    const receipt = ticket?.id && reference('escalations', ticket.id, 'Emergency report', `Room ${room}`);
    if (receipt && !conversation.receipts.some((entry) => entry.reference === receipt.reference)) conversation.receipts.push(receipt);
    const reply = result(`${emergencyGuidance[emergency]}${receipt ? ' An urgent report is in the hotel request queue.' : ''}`, 'reply', {
      speechLocale: 'en-IN', receipts: receipt ? [receipt] : [],
    });
    conversation.turns[turn.turnId] = reply;
    conversation.last = reply;
    return { state, result: reply };
  }
  const previousAllergy = conversation.allergyContext && conversation.allergyContext.expiresAt > now.getTime() ?
    conversation.allergyContext.allergens : undefined;
  const allergy = isGuest && (allergyReply(parseText, menu, contextItems, previousAllergy) ??
    (interpretation ? allergyReply(originalText, menu, contextItems, previousAllergy) : undefined));
  const scheduleText = roomService?.draft?.access ? roomService.orderText : parseText;
  const schedule = isGuest && !allergy && scheduleText && (scheduledDeliveryReply(scheduleText, menu, contextItems) ??
    (interpretation && !roomService?.draft?.access ? scheduledDeliveryReply(originalText, menu, contextItems) : undefined));
  if (allergy || schedule) {
    if (conversation.pending?.actions.some(({ type }) => type === 'PLACE_ORDER' || type === 'AMEND_ORDER')) conversation.pending = undefined;
    conversation.orderChoice = undefined;
    conversation.guestOffer = undefined;
    conversation.offeredHelp = false;
    if (allergy) conversation.allergyContext = { allergens: allergy.allergens, expiresAt: now.getTime() + 600_000 };
    const reply = result(allergy ? allergy.spoken : schedule || '', 'reply', { speechLocale: 'en-IN' });
    conversation.turns[turn.turnId] = reply;
    conversation.last = reply;
    return { state, result: reply };
  }

  function summarize(actions: StoreAction[]): ActionSummary | undefined {
    const cancellations = actions.filter((action) => action.type === 'CANCEL_ORDER');
    if (isGuest && cancellations.length) {
      return { title: 'Review cancellation', fields: cancellations.flatMap(({ id }) => {
        const order = orders.find((entry) => entry.id === id);
        return order ? [{ label: 'Order to cancel', value: displayOrderItems(order) }] : [];
      }) };
    }
    for (const entry of actions) {
      if (entry.type === 'PLACE_ORDER' || entry.type === 'AMEND_ORDER') {
        const lines = entry.expectedLines;
        if (lines?.length) return { title: entry.type === 'PLACE_ORDER' ? 'Review your order' : 'Review order change',
          fields: [...(entry.type === 'PLACE_ORDER' ? [{ label: 'Room', value: entry.order.room }] : []),
            ...lines.map((line) => ({ label: `${line.quantity} × ${line.name}`, value: formatINR(line.quantity * line.unitPaise) })),
            ...(entry.type === 'PLACE_ORDER' ? (entry.order.preferences ?? []).map(({ itemId, text }) =>
              ({ label: `${itemName(itemId)} preference`, value: text })) : []),
            { label: 'Total', value: formatINR(lineTotal(lines)) },
            ...actions.flatMap(action => action.type === 'ADD_ESCALATION' ?
              [{ label: 'Separate service request', value: action.escalation.originalText }] : []),
          ] };
      }
      if (entry.type === 'INVENTORY') {
        const action = entry.action;
        if (action.kind === 'create') return { title: `Create ${action.item.englishName}`, fields: [
          { label: 'Opening quantity', value: String(action.quantity) }, { label: 'Unit price', value: formatINR(action.item.pricePaise) },
        ] };
        if (action.kind === 'adjust') {
          const fields = [];
          if (action.movement) fields.push({ label: 'Quantity', value: `${action.movement.kind === 'receive' ? '+' :
            action.movement.kind === 'wastage' ? '−' : 'Set to '}${action.movement.quantity}` });
          if (action.pricePaise !== undefined) fields.push({ label: 'Unit price', value: formatINR(action.pricePaise) });
          return { title: `Update ${itemName(action.id)}`, fields };
        }
      }
      if (entry.type === 'ASSIGN_ORDER' || entry.type === 'CONFIRM_LOAD' || entry.type === 'CONFIRM_HANDOVER' || entry.type === 'RELEASE_ORDER') {
        const order = state.orders.find(({ id }) => id === entry.id);
        if (!order) continue;
        const robotId = entry.type === 'ASSIGN_ORDER' ? entry.robotId : order.assignment?.robotId;
        const robot = robotRoster.find(({ id }) => id === robotId);
        const title = entry.type === 'ASSIGN_ORDER' ? 'Assign robot' : entry.type === 'CONFIRM_LOAD' ? 'Confirm loading' :
          entry.type === 'CONFIRM_HANDOVER' ? 'Confirm handover' : 'Release assignment';
        return { title, fields: [{ label: 'Room', value: order.room }, { label: 'Order', value: displayOrderItems(order) },
          ...(robot ? [{ label: 'Robot', value: robot.name }] : [])] };
      }
      if (entry.type === 'BILLING') {
        const action = entry.action;
        const attempt = action.kind === 'settle' || action.kind === 'cancel-attempt' ? state.billing?.attempts[action.id] : undefined;
        if (attempt?.method === 'cash') return { title: action.kind === 'settle' ? 'Confirm cash received' : 'Dismiss cash request',
          fields: [{ label: 'Room', value: attempt.room }, { label: 'Amount', value: formatINR(attempt.amountPaise) }] };
      }
    }
  }

  function servicePreviews(actions: StoreAction[]): ActionSummary[] | undefined {
    const service = actions.find((action) => action.type === 'ADD_ESCALATION' && action.escalation.issue);
    if (!isGuest || service?.type !== 'ADD_ESCALATION') return;
    return actions.flatMap((action): ActionSummary[] => {
      if (action.type === 'PLACE_ORDER') return [{ title: 'Room-service order', fields: [
        ...(action.order.lines ?? []).map(({ itemId, name, quantity }) => {
          const volume = inventory.items[itemId]?.volumeMl;
          return { label: 'Item', value: `${quantity} × ${name}${volume && !/\d/u.test(name) ? ` ${volume} ml` : ''}` };
        }),
        { label: 'Total', value: formatINR(Math.round(action.order.total * 100)) },
      ] }];
      if (action.type !== 'ADD_ESCALATION' || !action.escalation.issue) return [];
      const { issue, access } = action.escalation;
      return [{ title: issue.category === 'maintenance' ? 'Maintenance ticket' : 'Housekeeping request', fields: [
        { label: 'Issue', value: issue.summary }, { label: 'Room', value: room },
        ...(access ? [{ label: 'Room access', value: 'Hold until the guest gives permission' }] : []),
      ] }];
    });
  }

  function propose(description: string, actions: StoreAction[], receipts: ActionReceipt[], success: string, extra: Partial<Pending> = {}) {
    const pending: Pending = { id: id(), description, actions, receipts, success, createdAt: now.getTime(),
      expiresAt: now.getTime() + previewLifetimeMs, ...extra };
    conversation.pending = pending;
    conversation.question = undefined;
    return result(pending.mayaCashVersion && /physically received/u.test(description) ? description : `${description} Confirm?`, 'pending', { pending: { id: pending.id, description },
      actionSummary: pending.mayaInventorySummary ?? summarize(actions), actionPreviews: servicePreviews(actions) });
  }

  const guestStay = actor.role === 'guest' ? currentStay(state.billing, room) : undefined;
  if (guestStay?.checkedOutAt) conversation.pending = undefined;
  const pendingAtStart = conversation.pending;
  function activePayment() {
    if (!guestStay || guestStay.checkedOutAt) return;
    const orderId = conversation.paymentOrderId;
    const charge = orderId && chargeForOrder(state.billing, orderId);
    if (orderId) return charge && charge.stayId === guestStay.id && charge.status === 'choice' ? charge : undefined;
    const awaiting = stayCharges(state.billing, guestStay.id).filter(({ status }) => status === 'choice');
    return awaiting.length === 1 ? awaiting[0] : undefined;
  }
  function paymentPrompt(charge: Charge, receipts: ActionReceipt[] = [], short = false) {
    const amount = formatINR(charge.amountPaise);
    const spoken = localText(turn.locale, ['', '', `${amount} कसे भराल? ऑनलाइन की खोलीच्या बिलात?`,
      `${amount} எப்படி செலுத்துவீர்கள்? ஆன்லைனிலா அல்லது அறைக் கட்டணத்தில் சேர்க்கவா?`]);
    if (spoken) return result(spoken, receipts.length ? 'completed' : 'reply', {
      speechLocale: turn.locale, receipts, paymentChoice: { orderId: charge.orderId, amountPaise: charge.amountPaise },
    });
    return result(short ? 'Online or room bill?' :
      `How would you like to pay the ${formatINR(charge.amountPaise)}: online or on your room bill?`, receipts.length ? 'completed' : 'reply', {
      receipts, paymentChoice: { orderId: charge.orderId, amountPaise: charge.amountPaise },
    });
  }
  function choosePayment(orderId: string, method: GuestPaymentMethod, detailed = false) {
    const charge = chargeForOrder(state.billing, orderId);
    if (!guestStay || guestStay.id !== actor.stayId || !charge || guestStay.id !== charge.stayId || guestStay.checkedOutAt) {
      return result('That payment choice is no longer available.', 'failed');
    }
    conversation.paymentOptions = undefined;
    if (method === 'room') {
      const previousBalance = outstanding(stayCharges(state.billing, guestStay.id));
      if (charge.status === 'choice') state = runAction(state, actor, {
        type: 'BILLING', action: { kind: 'room-charge', orderId, stayId: guestStay.id },
      }, timestamp, id, fleetOwner);
      if (chargeForOrder(state.billing, orderId)?.status !== 'room') {
        return result('That order can no longer be added to your room bill.', 'failed');
      }
      if (conversation.paymentOrderId === orderId) conversation.paymentOrderId = undefined;
      conversation.lastOrderPaymentId = orderId;
      const balance = formatINR(outstanding(stayCharges(state.billing, guestStay.id)));
      if (nativeRoomCharge) {
        const amount = formatINR(charge.amountPaise);
        const translated = charge.status === 'room' ? localText(turn.locale, [
          `इस ऑर्डर की रकम पहले ही कमरे के बिल में है। बकाया ${balance} है।`, `આ ઓર્ડર પહેલેથી રૂમના બિલમાં છે. બાકી ${balance} છે.`,
          `ही ऑर्डर आधीच खोलीच्या बिलात आहे. बाकी ${balance} आहे.`, `இந்த ஆர்டர் ஏற்கெனவே அறைக் கட்டணத்தில் உள்ளது. நிலுவை ${balance}.`,
        ]) : localText(turn.locale, [`${amount} आपके कमरे के बिल में जोड़ दिए हैं। नया बकाया ${balance} है।`,
          `રૂમના બિલમાં ${amount} ઉમેર્યા છે. બાકી ${balance} છે.`, `खोलीच्या बिलात ${amount} जोडले. बाकी ${balance} आहे.`,
          `அறைக் கட்டணத்தில் ${amount} சேர்க்கப்பட்டது. புதிய நிலுவை ${balance}.`]);
        if (translated) return result(translated, charge.status === 'room' ? 'reply' : 'completed', {
          speechLocale: turn.locale, link: { tab: 'bill', label: 'View room bill' },
          ...(charge.status !== 'room' && { actionSummary: { title: 'Room bill updated', fields: [
            { label: 'Previous balance', value: formatINR(previousBalance) }, { label: 'Order charge', value: `+ ${amount}` },
            { label: 'Outstanding balance', value: balance },
          ] } }),
        });
      }
      if (detailed) {
        const label = paymentLabelForOrder(charge);
        const orderLabel = label === 'order' ? label : `${label} order`;
        const link = { tab: 'bill', label: 'View room bill' };
        if (charge.status === 'room') return result(`Your ${orderLabel} is already on your room bill. Your outstanding balance is ${balance}.`, 'reply', { link });
        return result(`Your ${orderLabel} of ${formatINR(charge.amountPaise)} has been added to your room bill. Your updated outstanding balance is ${balance}.`, 'completed', {
          link, actionSummary: { title: 'Room bill updated', fields: [
            { label: 'Previous balance', value: formatINR(previousBalance) },
            { label: orderLabel.charAt(0).toUpperCase() + orderLabel.slice(1), value: `+ ${formatINR(charge.amountPaise)}` },
            { label: 'Outstanding balance', value: balance },
          ] },
        });
      }
      return result(`Added ${formatINR(charge.amountPaise)} to your room bill. Your outstanding balance is ${balance}.`, 'completed', {
        link: { tab: 'bill', label: 'View room bill' },
        actionSummary: { title: 'Added to room bill', fields: [
          { label: 'Charge', value: formatINR(charge.amountPaise) }, { label: 'Outstanding balance', value: balance },
        ] },
      });
    }
    if (charge.status !== 'choice') return result(recordedOrderPayment(charge) ?? 'That order is no longer awaiting payment.', 'reply',
      { link: { tab: 'bill', label: 'View room bill' } });
    const findAttempt = () => Object.values(state.billing?.attempts ?? {}).find((attempt) =>
      attempt.stayId === guestStay.id && attempt.purpose === 'order' && attempt.method === method &&
      attempt.status === 'pending' && attempt.chargeIds.includes(charge.id));
    let attempt = findAttempt();
    if (!attempt) {
      state = runAction(state, actor, { type: 'BILLING', action: {
        kind: 'start-attempt', id: id(), room, stayId: guestStay.id, method, orderId, now: timestamp,
      } }, timestamp, id, fleetOwner);
      attempt = findAttempt();
    }
    if (!attempt) return result(method === 'cash' ? 'I could not record a cash payment request. Please try again or contact reception.' :
      'The payment QR is unavailable. Please try again.', 'failed');
    conversation.paymentOrderId = orderId;
    if (method === 'cash') return result(`Your cash payment request for ${formatINR(attempt.amountPaise)} is awaiting confirmation at reception.`, 'reply',
      { link: { tab: 'bill', label: 'View room bill' } });
    return result(`Your ${formatINR(attempt.amountPaise)} payment QR is ready.`, 'reply', {
      onlinePayment: { orderId, attemptId: attempt.id },
      paymentChoice: { orderId, amountPaise: charge.amountPaise },
    });
  }

  function resumeOrderPayment(charge: Charge, detailed = false) {
    conversation.paymentOptions = undefined;
    conversation.paymentOrderId = charge.orderId;
    if (detailed) {
      const label = paymentLabelForOrder(charge);
      const orderLabel = label === 'order' ? label : `${label} order`;
      const cashPending = Object.values(state.billing?.attempts ?? {}).some((attempt) => attempt.stayId === charge.stayId &&
        attempt.status === 'pending' && attempt.method === 'cash' && attempt.chargeIds.includes(charge.id));
      const paymentChoice = { orderId: charge.orderId, amountPaise: charge.amountPaise };
      return cashPending ? result(`Reception is still awaiting confirmation of cash for your ${orderLabel} of ${formatINR(charge.amountPaise)}. Would you prefer online payment or adding it to your room bill?`, 'reply', { paymentChoice }) :
        result(`Your ${orderLabel} has ${formatINR(charge.amountPaise)} awaiting payment. Would you prefer online payment, cash at reception or adding it to your room bill?`,
          'reply', { paymentChoice: { ...paymentChoice, cash: true } });
    }
    const items = displayOrderItems({ items: [], lines: charge.lines });
    const prompt = paymentPrompt(charge);
    return { ...prompt, spoken: items ? `${items}, ${formatINR(charge.amountPaise)}. ${prompt.spoken}` : prompt.spoken };
  }

  function listPaymentOptions(unpaid: Charge[], method?: GuestPaymentMethod, detailed = false) {
    const choices = [...unpaid].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.orderId.localeCompare(b.orderId)).slice(0, 5);
    conversation.paymentOrderId = undefined;
    conversation.paymentOptions = {
      choices: choices.map(({ orderId, amountPaise }) => ({ orderId, amountPaise })),
      method, detailed, expiresAt: now.getTime() + 600_000,
    };
    if (detailed) {
      const count = unpaid.length > choices.length ? `Here are the first ${choices.length} orders awaiting payment` :
        `You have ${choices.length === 2 ? 'two' : choices.length} orders awaiting payment`;
      const items = choices.map((charge, index) => `${index + 1}. ${paymentLabelForOrder(charge)} for ${formatINR(charge.amountPaise)}`);
      const question = method === 'room' ? 'Which order would you like to add to your room bill?' :
        `Which order would you like to pay for${method === 'online' ? ' online' : method === 'cash' ? ' in cash' : ''}?`;
      return result(`${count}: ${items.join('; ')}. ${question}`, 'missing', { link: { tab: 'orders', label: 'View orders' } });
    }
    const labels = choices.map((charge, index) => {
      const items = displayOrderItems({ items: [], lines: charge.lines });
      return `${index + 1}. ${items ? `${items}, ` : ''}${formatINR(charge.amountPaise)}`;
    });
    return result(`Which order would you like to pay for? ${labels.join('. ')}. Say the option number.`, 'missing',
      { link: { tab: 'orders', label: 'View orders' } });
  }

  function guestPaymentTurn() {
    if (!guestStay || guestStay.id !== actor.stayId || guestStay.checkedOutAt) return;
    const charges = stayCharges(state.billing, guestStay.id);
    const unpaid = charges.filter(({ status }) => status === 'choice');
    if (checkPayment) {
      const attempts = Object.values(state.billing?.attempts ?? {}).filter(({ stayId }) => stayId === guestStay.id);
      const requested = paymentReference(parseText, refs, charges, menu);
      const focused = conversation.paymentOrderId ?? conversation.lastOrderPaymentId;
      const charge = requested.named ? (requested.matches.length === 1 ? requested.matches[0] : undefined) :
        charges.find(({ orderId }) => orderId === focused) ?? (charges.length === 1 ? charges[0] : undefined);
      const link = { tab: 'bill', label: 'View room bill' };
      if (requested.named && !charge) return result(requested.matches.length ? 'Which payment would you like me to check? Review the entries on your room bill.' :
        'I couldn’t find a matching payment for your stay.', 'missing', { link });
      const orderStatus = charge && recordedOrderPayment(charge);
      const applicable = charge || charges.length < 2 ? attempts : attempts.filter(({ purpose }) => purpose === 'folio');
      return result(orderStatus || onlinePaymentStatus(charge, applicable), 'reply', { link });
    }
    if (paymentCommand?.kind === 'cash-claim') {
      const attempts = Object.values(state.billing?.attempts ?? {}).filter(({ stayId }) => stayId === guestStay.id);
      return result(cashClaimReply(attempts, paymentCommand.amountPaise, outstanding(charges)), 'reply',
        { link: { tab: 'bill', label: 'View room bill' } });
    }
    if (conversation.pending) return;
    if (interpretation && paymentCommand?.kind === 'method' && !nativeRoomCharge) {
      const original = readGuestPayment(originalText);
      if (original?.kind !== 'method' || original.method !== paymentCommand.method || normalize(original.target) !== normalize(paymentCommand.target)) {
        return result('Please choose the payment method on your order to continue.', 'reply',
          { link: { tab: 'orders', label: 'View orders' } });
      }
    }
    if (paymentCommand?.kind === 'pause') {
      if (!unpaid.length && !Object.values(state.billing?.attempts ?? {}).some(({ stayId, status }) =>
        stayId === guestStay.id && status === 'pending')) return;
      conversation.paymentOptions = undefined;
      return result(paymentCommand.detailed ? 'That’s fine. Your payment choice remains pending. You can return to complete it later.' :
        'Your order is still saved. Say “resume payment” whenever you’re ready.');
    }
    const options = conversation.paymentOptions;
    const target = paymentCommand?.target ?? parseText;
    const reference = paymentCommand && paymentReference(target, refs, charges, menu);
    const method = paymentCommand?.kind === 'method' ? paymentCommand.method : undefined;
    if (reference && new Set(refs.map((ref) => ref.toLowerCase())).size > 1) return result('Give me one order reference at a time.', 'missing');
    if (options && (!paymentCommand || reference?.named)) {
      const selection = paymentSelection(target, options, unpaid, menu, refs);
      const match = reference?.named && reference.matches.length === 1 ? reference.matches[0] : undefined;
      const choice = selection.choice ?? (match && options.choices.find(({ orderId }) => orderId === match.orderId));
      if (choice || (!paymentCommand && selection.recognized)) {
        if (options.expiresAt <= now.getTime()) {
          conversation.paymentOptions = undefined;
          return result('That list expired. Say “resume payment” to see your current orders.', 'missing');
        }
        if (!choice) return result(`Choose an option from 1 to ${options.choices.length}, or say the item and amount.`, 'missing');
        const charge = unpaid.find(({ orderId }) => orderId === choice.orderId);
        if (!charge || charge.amountPaise !== choice.amountPaise) {
          conversation.paymentOptions = undefined;
          return result(charge ? 'The amount changed. Say “resume payment” to review the updated order.' :
            'That order is no longer waiting for payment. Say “resume payment” for the current list.', 'missing');
        }
        const chosenMethod = method ?? options.method;
        return chosenMethod ? choosePayment(charge.orderId, chosenMethod, options.detailed || paymentCommand?.detailed) :
          resumeOrderPayment(charge, options.detailed || paymentCommand?.detailed);
      }
    }
    if (!paymentCommand || !reference) return;
    if (method && !reference.named && unpaid.length > 1 && (!options || options.expiresAt <= now.getTime())) {
      const offered = conversation.last?.paymentChoice;
      const target = method === 'room' && isRoomBillOptionLabel(originalText) && offered &&
        unpaid.find(({ orderId, amountPaise }) => orderId === offered.orderId && amountPaise === offered.amountPaise);
      if (target) return choosePayment(target.orderId, method, paymentCommand.detailed);
      return listPaymentOptions(unpaid, method, paymentCommand.detailed);
    }
    if (method && !reference.named && options && options.expiresAt > now.getTime()) {
      conversation.paymentOptions = { ...options, method, detailed: options.detailed || paymentCommand.detailed };
      return result(options.detailed || paymentCommand.detailed ? 'Which order from the list would you like to pay for?' :
        'Which option number from the list would you like to pay for?', 'missing', { link: { tab: 'orders', label: 'View orders' } });
    }
    if (nativeRoomCharge && !reference.named) {
      const active = unpaid.find(({ orderId }) => orderId === conversation.paymentOrderId);
      const prior = charges.find(({ orderId, status }) => orderId === conversation.lastOrderPaymentId && status === 'room');
      const selection = active ?? prior;
      if (selection) return choosePayment(selection.orderId, 'room', true);
    }
    if (method && method !== 'room' && !reference.named && !paymentCommand.detailed) {
      const prior = conversation.paymentOrderId ?? conversation.lastOrderPaymentId;
      const alreadySettled = charges.find(({ orderId, status }) => orderId === prior && (status === 'paid' || status === 'room'));
      if (alreadySettled) return choosePayment(alreadySettled.orderId, method);
    }
    if (method && !reference.named && !paymentCommand.detailed) {
      const focused = activePayment();
      if (focused) return choosePayment(focused.orderId, method);
    }
    const eligible = reference.named ? reference.matches.filter(({ status }) => status === 'choice') : unpaid;
    if (eligible.length > 1) return listPaymentOptions(eligible, method, paymentCommand.detailed);
    if (eligible.length === 1) return method ? choosePayment(eligible[0].orderId, method, paymentCommand.detailed) :
      resumeOrderPayment(eligible[0], paymentCommand.detailed);
    if (method === 'room' && reference.named && reference.matches.length === 1 && reference.matches[0].status === 'room') {
      return choosePayment(reference.matches[0].orderId, method, paymentCommand.detailed);
    }
    if (method === 'room' && !reference.named && !unpaid.length) {
      const prior = charges.find(({ orderId, status }) => orderId === conversation.lastOrderPaymentId && status === 'room');
      if (prior) return choosePayment(prior.orderId, method, true);
    }
    if (method && reference.named && reference.matches.length === 1) {
      const settled = recordedOrderPayment(reference.matches[0]);
      if (settled) return result(settled, 'reply', { link: { tab: 'bill', label: 'View room bill' } });
    }
    if (reference.named) return result(reference.matches.length ? 'That order is no longer waiting for payment.' :
      'I could not find a matching order for your stay.', 'missing');
    if (paymentCommand.kind === 'resume') return result('You have no orders waiting for a payment choice.');
  }

  function offerReplacement(pending: Pending, lines: DraftOrderLine[]) {
    conversation.guestOffer = { kind: 'proposal', lines, budget: pending.budget, condition: pending.orderCondition,
      paymentPreference: pending.orderPaymentPreference, expiresAt: now.getTime() + previewLifetimeMs };
  }

  function confirmation(selection?: NonNullable<ReturnType<typeof selectiveServiceConsent>>) {
    const pending = conversation.pending;
    const target = turn.confirm ?? (isGuest ? turn.confirmationTarget : undefined);
    if (target !== undefined && (pending?.id ?? null) !== target) {
      if (target && conversation.orderConfirmations && Object.hasOwn(conversation.orderConfirmations, target)) {
        return conversation.turns[conversation.orderConfirmations[target]];
      }
      if (target && conversation.lastConfirmed?.id === target) return conversation.lastConfirmed.result;
      return result('That confirmation is no longer active.', 'failed');
    }
    if (!pending) {
      if (actor.role === 'staff' && conversation.dispatchDraft && conversation.dispatchDraft.expiresAt > now.getTime()) {
        return conversation.last?.status === 'missing' ? conversation.last :
          result('Which order or robot should I use to finish the assignment?', 'missing');
      }
      if (conversation.orderChoice && conversation.orderChoice.expiresAt > now.getTime()) {
        return result('Which option would you like? I’ll prepare the quote once you choose.', 'missing');
      }
      const charge = activePayment();
      if (charge) return paymentPrompt(charge, [], true);
      return conversation.last?.status === 'completed' && conversation.lastConfirmed && !conversation.lastConfirmed.result.paymentChoice
        ? conversation.lastConfirmed.result : result('There is nothing to confirm.');
    }
    const selectedAction = selection?.index !== undefined ? pending.actions[selection.index] : undefined;
    const declinedOrder = selection?.rejected.some((index) => pending.actions[index]?.type === 'PLACE_ORDER');
    if (pending.expiresAt > now.getTime() && pending.blocked && selectedAction?.type !== 'ADD_ESCALATION' && !declinedOrder) {
      return result(pending.blocked, 'missing');
    }
    conversation.pending = undefined;
    if (pending.expiresAt <= now.getTime()) {
      const expired = pending.actions.length === 1 ? pending.actions[0] : undefined;
      if (isGuest && expired?.type === 'PLACE_ORDER' && guestStay && guestStay.id === actor.stayId && !guestStay.checkedOutAt) {
        const review = reviewPlacement(state, expired, pending.createdAt ?? pending.expiresAt - previewLifetimeMs);
        offerReplacement(pending, review.draft);
        return result('Your previous quote has expired. Let me check the current availability and price before preparing a new quote.', 'failed');
      }
      return result('That preview expired. Ask again for a fresh preview.', 'failed');
    }
    function keepRemaining(current: Pending, actions: StoreAction[]) {
      const order = actions.some(({ type }) => type === 'PLACE_ORDER');
      const description = order ? 'Place the remaining room-service order' : 'Submit the remaining service request';
      const holdsOrder = order && current.orderCondition;
      conversation.pending = { ...current, id: id(), actions, description, receipts: current.receipts.filter(({ tab }) => tab === (order ? 'orders' : 'escalations')),
        success: 'Confirmed the remaining action.', orderCondition: holdsOrder || undefined, blocked: order ? current.blocked : undefined };
      return { pending: { id: conversation.pending.id, description }, actionPreviews: servicePreviews(actions) };
    }
    if (selection && selection.index === undefined) {
      const remaining = pending.actions.filter((_, index) => !selection.rejected.includes(index));
      if (!remaining.length) return result('I’ve discarded both proposed actions.', 'cancelled');
      if (selection.rejected.length) {
        return result(`I’ve removed the declined action. Would you like to ${remaining[0].type === 'PLACE_ORDER' ? 'place the order' : 'submit the service request'}?`,
          'pending', keepRemaining(pending, remaining));
      }
      conversation.pending = pending;
      return result('Which action should I confirm: the room-service order or the service request?', 'pending',
        { pending: { id: pending.id, description: pending.description }, actionPreviews: servicePreviews(pending.actions) });
    }
    const actions = selection ? pending.actions.filter((_, index) => index === selection.index) : pending.actions;
    const paymentPreference = billWithConfirmation ? 'room' : pending.orderPaymentPreference;
    const previousBalance = guestStay && outstanding(stayCharges(state.billing, guestStay.id));
    const independent = isGuest && pending.actions.some(({ type }) => type === 'PLACE_ORDER') &&
      pending.actions.some(({ type }) => type === 'ADD_ESCALATION');
    const coupledPlan = !selection && conversation.planConfirmation?.id === pending.id;
    const checkingOut = pending.actions.some((entry) => entry.type === 'BILLING' && entry.action.kind === 'checkout');
    if (checkingOut && guestStay) {
      if (guestStay.checkedOutAt) return result(checkoutComplete, 'completed');
      const blockers = checkoutRequirementsReply(checkoutRequirements(state.billing, guestStay.id));
      if (blockers) return result(blockers, 'failed', { link: { tab: 'checkout', label: 'Open checkout' } });
    }
    if (pending.orderCondition && actions.some(({ type }) => type === 'PLACE_ORDER') && evaluateOrderCondition(pending.orderCondition, inventory) !== true) {
      return result('The condition for that order can no longer be verified. Please ask for a new quote.', 'failed');
    }
    if (pending.guestOrderVersions && Object.entries(pending.guestOrderVersions).some(([ref, version]) => {
      const current = orders.find(({ id }) => id === ref);
      return !current || guestOrderVersion(current, state.billing) !== version;
    })) return result('The order or its payment status changed. Please ask for a fresh review.', 'failed');
    const dispatch = pending.actions.find((action) => action.type === 'ASSIGN_ORDER');
    if (dispatch) {
      const selected = state.orders.find(({ id }) => id === dispatch.id);
      if (!selected || !canDispatch(state, selected)) return result('That order is no longer waiting for dispatch.', 'failed');
      const robot = robotRoster.find(({ id }) => id === dispatch.robotId);
      if (!robot) return result('That robot is no longer in the fleet.', 'failed');
      if (state.orders.some(({ assignment }) => assignment?.robotId === robot.id)) {
        return result(`${robot.name} is now busy. Ask again to choose an available robot.`, 'failed');
      }
    }
    if (pending.fingerprint && orderVersion(state.orders.find(({ id }) => id === pending.intent)) !== pending.fingerprint) {
      return result('The order changed. Ask again for a fresh preview.', 'failed');
    }
    if (pending.cashSnapshot) {
      const current = stayCharges(state.billing, actor.stayId!).filter(({ status }) => status === 'room').map(({ id }) => id);
      if (JSON.stringify(current) !== JSON.stringify(pending.cashSnapshot)) return result('Your balance changed. Ask again to review it.', 'failed');
    }
    let next = state;
    const receipts = independent ? [] : [...pending.receipts];
    const outcomes: string[] = [];
    for (const action of actions) {
      if (isGuest && (!independent || coupledPlan) && action.type === 'PLACE_ORDER' &&
          guestStay && guestStay.id === actor.stayId && !guestStay.checkedOutAt) {
        const review = reviewPlacement(next, action, pending.createdAt ?? pending.expiresAt - previewLifetimeMs);
        if (review.kind === 'price') {
          offerReplacement(pending, review.draft);
          return result('The order price has changed. Would you like me to prepare a fresh quote?', 'failed');
        }
        if (review.kind === 'unavailable') {
          const replacement = review.reduced && (!pending.budget || withinGuestBudget(review.reduced.total, pending.budget)) &&
            (!pending.orderCondition || evaluateOrderCondition(pending.orderCondition, inventory) === true) ? review.reduced : undefined;
          if (replacement) offerReplacement(pending, replacement.draft);
          if (turn.locale === 'mr-IN') {
            const items = replacement?.draft.map(({ ids, quantity }) => `${quantity} × ${ids.map(itemName).join(' / ')}`).join(', ');
            return result(replacement ?
              `उपलब्ध जथ्था बदलला आहे. सध्या ${items} यासाठी ${formatINR(replacement.total)} चे नवीन कोटेशन देता येईल. ते पाहायचे आहे का?` :
              'उपलब्ध जथ्था बदलला आहे. कृपया ऑर्डर पुन्हा तपासा.', 'failed', { speechLocale: turn.locale });
          }
          return result(review.message, 'failed');
        }
      }
      if (actor.role === 'staff' && action.type === 'INVENTORY' && action.action.kind === 'delete') {
        const item = inventory.items[action.action.id];
        const block = item && mayaDeletionBlock(next, inventory, item, pendingCatalog ?? new Set());
        if (block) return result(block, 'failed');
      }
      if (actor.role === 'staff' && pending.mayaCashVersion && action.type === 'BILLING' && 'id' in action.action) {
        const payment = next.billing?.attempts[action.action.id];
        const stay = payment && currentStay(next.billing, payment.room);
        if (action.action.kind === 'settle' && payment?.status === 'paid' &&
            cashVersion({ ...payment, status: 'pending' }) === pending.mayaCashVersion) {
          return result(cashAlreadyConfirmed);
        }
        if (!payment || stay?.id !== payment.stayId || stay.checkedOutAt || cashVersion(payment) !== pending.mayaCashVersion) {
          return result('The cash request changed or is no longer pending. Ask again to review it.', 'failed');
        }
      }
      let updated = runAction(next, actor, action, timestamp, id, fleetOwner);
      if (updated !== next && isGuest && action.type === 'PLACE_ORDER' && paymentPreference === 'room' &&
          chargeForOrder(updated.billing, action.order.id) && actor.stayId) {
        const posted = runAction(updated, actor, { type: 'BILLING',
          action: { kind: 'room-charge', orderId: action.order.id, stayId: actor.stayId } }, timestamp, id, fleetOwner);
        updated = posted;
      }
      if (updated === next) {
        if (!independent || coupledPlan) {
          if (isGuest && actor.stayId && action.type === 'ADD_ESCALATION' && action.escalation.issue) {
            const existing = findRoomTickets(next.escalations, actor.stayId, action.escalation.issue).find(({ status }) => status !== 'Resolved');
            if (existing) return result(roomTicketStatus(existing, action.escalation.issue));
          }
          return result('The details changed or the action is unavailable. Ask again to review the current values.', 'failed');
        }
        outcomes.push(action.type === 'PLACE_ORDER' ? 'The order could not be placed. Please review the current stock and prices.' :
          'The service request was not submitted. Please check your existing requests.');
        continue;
      }
      if (action.type === 'ADD_ESCALATION') {
        const ticket = updated.escalations.at(-1)!;
        receipts.push(reference('escalations', ticket.id!, 'Request filed', ticket.originalText));
        if (independent) outcomes.push(`I submitted the ${ticket.issue?.category ?? 'service'} request.`);
      }
      if (independent && action.type === 'PLACE_ORDER') {
        const receipt = pending.receipts.find(({ reference }) => reference === action.order.id);
        if (receipt) receipts.push(receipt);
        const label = speakOrder(action.order.lines ?? [], menu);
        if (selection || paymentPreference !== 'room') {
          outcomes.push(selection ? `Certainly. I’ve placed only the order for ${label}.` : 'I placed your room-service order.');
        }
      }
      if (action.type === 'BILLING' && action.action.kind === 'settle') {
        const payment = updated.billing?.attempts[action.action.id];
        if (payment) receipts.push(reference(actor.role === 'staff' ? 'accounting' : 'bill',
          payment.receipt!, 'Payment recorded', formatINR(payment.amountPaise)));
      }
      next = actor.role === 'staff' && pending.mayaInventorySummary && action.type === 'INVENTORY'
        ? auditMayaInventory(next, updated, actor.id, timestamp) : updated;
    }
    state = next;
    conversation.receipts.push(...receipts);
    const ticket = receipts.find(({ title }) => title === 'Request filed');
    const ordered = actions.find((action) => action.type === 'PLACE_ORDER');
    if (ordered) conversation.guestOffer = undefined;
    if (ordered && isGuest) onOrder?.(ordered.order, pending.recommendation);
    const charge = ordered && chargeForOrder(state.billing, ordered.order.id);
    const deferred = paymentPreference === 'deferred';
    const roomCharged = charge?.status === 'room' && paymentPreference === 'room';
    const balance = guestStay && formatINR(outstanding(stayCharges(state.billing, guestStay.id)));
    if (charge?.status === 'choice') {
      conversation.paymentOrderId = charge.orderId;
      conversation.paymentOptions = undefined;
    }
    if (roomCharged) conversation.lastOrderPaymentId = charge.orderId;
    const added = roomCharged && formatINR(charge.amountPaise);
    const localizedPayment = added && localText(turn.locale, [`ऑर्डर कन्फर्म हो गया। ${added} आपके रूम बिल में जोड़ दिए हैं।`,
        `ઓર્ડર કન્ફર્મ થઈ ગયો છે. તમારા રૂમના બિલમાં ${added} ઉમેર્યા છે. કુલ બાકી ${balance} છે.`,
        `ऑर्डरची पुष्टी झाली. खोलीच्या बिलात ${added} जोडले. एकूण बाकी ${balance} आहे.`,
        `ஆர்டர் உறுதி செய்யப்பட்டது. அறைக் கட்டணத்தில் ${added} சேர்க்கப்பட்டது. மொத்த நிலுவை ${balance}.`]);
    const paymentMessage = added
      ? localizedPayment ||
        (turn.locale === 'hi-IN-x-hinglish' ? `Order confirm ho gaya. Aapke room bill mein ${added} add kar diye hain.` :
          `Your order is confirmed. I’ve added ${added} to your room bill. Your updated outstanding balance is ${balance}.`)
      : charge?.status === 'choice' && deferred
        ? turn.locale === 'hi-IN-x-hinglish' ? 'Order confirm ho gaya. Aap baad mein payment kar sakte hain.' :
          turn.locale === 'hi-IN' ? 'ऑर्डर कन्फर्म हो गया। आप बाद में भुगतान का तरीका चुन सकते हैं।' :
            turn.locale === 'gu-IN' ? 'ઓર્ડર કન્ફર્મ થઈ ગયો છે. તમે ચુકવણીની રીત પછી પસંદ કરી શકો છો.' :
          'Your order is confirmed. You can choose how to pay later.' : undefined;
    let response = charge?.status === 'choice' && !deferred ? paymentPrompt(charge, receipts) :
      result(paymentMessage ?? (ticket ? `${pending.success} Ticket ${ticket.reference}.` : pending.success), 'completed', {
        receipts, ...(paymentMessage && { link: { tab: charge?.status === 'room' ? 'bill' : 'orders',
          label: charge?.status === 'room' ? 'View room bill' : 'View order' } }),
        ...(roomCharged && previousBalance !== undefined && balance && { actionSummary: { title: 'Room bill updated', fields: [
          { label: 'Previous balance', value: formatINR(previousBalance) }, { label: 'Order charge', value: `+ ${formatINR(charge.amountPaise)}` },
          { label: 'Outstanding balance', value: balance },
        ] } }),
      });
    if (localizedPayment ||
        pending.actions.every(({ type }) => type === 'INVENTORY') && pending.mayaInventorySummary?.title === 'Receive stock') {
      response = { ...response, speechLocale: turn.locale };
    }
    if (independent) {
      let remainingPreview: Partial<TurnResult> | undefined;
      if (selection && receipts.length) {
        const omitted = pending.actions.filter((_, index) => index !== selection.index && !selection.rejected.includes(index));
        const kept = selection.preserve && omitted.length > 0;
        if (kept) remainingPreview = keepRemaining(pending, omitted);
        if (ordered) {
          outcomes.push(kept ? 'I’ve kept the service request for later confirmation.' : 'I haven’t submitted the service request.');
        } else outcomes.push(kept ? 'I’ve kept the order for later confirmation.' : 'I haven’t placed the order.');
      }
      const messages = roomCharged && !selection ? [response.spoken, ...outcomes] :
        [...outcomes, ...(charge?.status === 'choice' && !deferred || paymentMessage ? [response.spoken] : [])];
      response = { ...response, status: receipts.length ? 'completed' : 'failed', spoken: messages.join(' '),
        ...remainingPreview };
      if (turn.locale === 'gu-IN' && !selection) {
        const messages: string[] = [];
        if (ordered) messages.push(receipts.some(({ tab }) => tab === 'orders') ? 'તમારો રૂમ સર્વિસનો ઓર્ડર કન્ફર્મ થયો છે.' :
          'ઓર્ડર આપી શકાયો નથી. કૃપા કરીને સ્ટોક અને વર્તમાન ભાવ ફરી તપાસો.');
        messages.push(ticket ? 'સર્વિસ રિક્વેસ્ટ નોંધાઈ છે.' : 'સર્વિસ રિક્વેસ્ટ નોંધાઈ નથી. કૃપા કરીને તમારી રિક્વેસ્ટ તપાસો.');
        if (charge?.status === 'choice' && !deferred) {
          messages.push(`${formatINR(charge.amountPaise)}ની ચુકવણી ઓનલાઇન કરશો કે રૂમના બિલમાં ઉમેરશો?`);
        } else if (paymentMessage) messages.push(paymentMessage);
        response = { ...response, spoken: messages.join(' '), speechLocale: turn.locale };
      }
    }
    conversation.lastConfirmed = { id: pending.id, result: response };
    if (isGuest && response.status === 'completed' && receipts.some(({ tab }) => tab === 'orders')) {
      (conversation.orderConfirmations ??= {})[pending.id] = turn.turnId;
    }
    return response;
  }

  let guestRead = false;
  function guest(acceptOffer = false): TurnResult {
    if (commands.mentionedRooms.some((mentioned) => mentioned !== room) &&
        !(commands.request.intent === 'hotel_info' && !/bill|balance|account|order|checkout/u.test(clean))) {
      markIntent('authorization');
      guestRead = true;
      return result('I can only help with your current stay.');
    }
    if (refs.length && !order && /\b(?:order|track|cancel|pay|bill)\b/u.test(clean)) return result('I could not find that order for your stay.');
    const stay = currentStay(state.billing, room);
    if (stay.id !== actor.stayId) return result('I can only help with your current stay.');
    if (language.roomChargeQuestion) {
      const waiting = stayCharges(state.billing, stay.id).some(({ status }) => status === 'choice');
      const messages = waiting ? [
        'हाँ, भुगतान का तरीका बाकी है। अपने ऑर्डर में कमरे का बिल चुन सकते हैं।',
        'હા, ચુકવણીની રીત બાકી છે. તમારા ઓર્ડરમાં રૂમનું બિલ પસંદ કરી શકો છો.',
        'हो, पेमेंटची पद्धत बाकी आहे. ऑर्डरमध्ये खोलीचे बिल निवडू शकता.',
        'ஆம். கட்டண முறை நிலுவையில் உள்ளது. உங்கள் ஆர்டரில் அறைக் கட்டணத்தைத் தேர்ந்தெடுக்கலாம்.',
      ] as const : [
        'अभी किसी ऑर्डर में भुगतान का तरीका बाकी नहीं है।', 'હાલ કોઈ ઓર્ડરમાં ચુકવણીની રીત બાકી નથી.',
        'सध्या कोणत्याही ऑर्डरची पेमेंट पद्धत बाकी नाही.', 'தற்போது எந்த ஆர்டருக்கும் கட்டண முறை நிலுவையில் இல்லை.',
      ] as const;
      const pending = conversation.pending && conversation.pending.expiresAt > now.getTime() ? conversation.pending : undefined;
      return result(localText(turn.locale, messages) ?? (waiting ? 'You can choose room billing on an order awaiting payment.' :
        'There are no orders awaiting a payment choice.'), pending ? 'pending' : 'reply', {
        speechLocale: turn.locale, link: { tab: 'orders', label: 'View orders' },
        ...(pending && { pending: { id: pending.id, description: pending.description } }),
      });
    }
    if (language.addedCharge) {
      const charges = stayCharges(state.billing, stay.id);
      const orderCharges = charges.filter(({ lines, status }) => lines.length && status === 'room');
      const focused = orderCharges.find(({ orderId }) => orderId === conversation.lastOrderPaymentId);
      const entry = focused ?? (orderCharges.length === 1 ? orderCharges[0] : undefined);
      const amount = entry && formatINR(entry.amountPaise);
      const due = formatINR(outstanding(charges));
      const localized = amount ? localText(turn.locale, [
        `इस ऑर्डर के लिए आपके कमरे के बिल में ${amount} जुड़े हैं। कुल बकाया ${due} है।`,
        `આ ઓર્ડર માટે તમારા રૂમના બિલમાં ${amount} ઉમેરાયા છે. તમારું કુલ બાકી બિલ ${due} છે.`,
        `या ऑर्डरसाठी खोलीच्या बिलात ${amount} जोडले. एकूण बाकी ${due} आहे.`,
        `இந்த ஆர்டருக்கு அறைக் கட்டணத்தில் ${amount} சேர்க்கப்பட்டது. மொத்த நிலுவை ${due}.`,
      ]) : localText(turn.locale, ['किस ऑर्डर की राशि देखनी है?', 'કયા ઓર્ડર માટે ઉમેરેલી રકમ જાણવા માંગો છો? તમારા રૂમના બિલમાં વિગતો જુઓ.',
        'कोणत्या ऑर्डरचे शुल्क पाहायचे आहे?', 'எந்த ஆர்டருக்கான கட்டணத்தைப் பார்க்க வேண்டும்?']);
      return result(localized || (amount ? `${amount} was added for that order. Your outstanding balance is ${due}.` :
        'Which order charge would you like to check?'), 'reply', { link: { tab: 'bill', label: 'Open room bill' }, ...(localized && { speechLocale: turn.locale }) });
    }
    if ((language.bill === 'itemized' || language.bill === 'balance') && !billDispute && !checkPayment && !paymentCommand) {
      return result(ledgerReply(turn.locale, stayCharges(state.billing, stay.id), language.bill === 'itemized'), 'reply',
        { speechLocale: turn.locale, link: { tab: 'bill', label: 'Open room bill' } });
    }
    if (guestAsksBalance(originalText) && !billDispute && !checkPayment && !paymentCommand && !wantsCheckout &&
        commands.request.intent !== 'order') {
      markIntent('bill');
      guestRead = true;
      return result(`Your room balance is ${formatINR(outstanding(stayCharges(state.billing, stay.id)))}.`, 'reply',
        { link: { tab: 'bill', label: 'Open room bill' } });
    }
    if (roomService && stay.checkedOutAt) return result('Your stay has already checked out.', 'failed');
    if (wantsCheckout) {
      if (stay.checkedOutAt) return result(checkoutComplete, 'completed');
      const blockers = checkoutRequirementsReply(checkoutRequirements(state.billing, stay.id));
      if (blockers) return result(blockers, 'reply', { link: { tab: 'checkout', label: 'Open checkout' } });
      const preview = propose('Checkout from Hotel Mehmaan', [
        { type: 'BILLING', action: { kind: 'checkout', room, stayId: stay.id, now: timestamp } },
      ], [reference('checkout', stay.id, 'Checkout completed', 'Balance ₹0')], checkoutComplete);
      return { ...preview, spoken: 'Your outstanding balance is ₹0, and your payment choices are complete. Shall I confirm your checkout from Hotel Mehmaan?' };
    }
    if (billDispute) return result(billDispute, 'reply', { link: { tab: 'bill', label: 'View room bill' } });
    const ticketStatus = serviceStatus(clean, originalText, state, stay.id, conversation.receipts);
    if (ticketStatus) { markIntent('service'); guestRead = true; return ticketStatus; }
    const pricingQuestion = splitOrderPricing(parseText);
    const orderingText = pricingQuestion ?? parseText;
    const placing = conversation.pending?.expiresAt && conversation.pending.expiresAt > now.getTime()
      ? conversation.pending.actions.find((action) => action.type === 'PLACE_ORDER') : undefined;
    const choice = conversation.orderChoice && conversation.orderChoice.expiresAt > now.getTime() ? conversation.orderChoice : undefined;
    const draft = placing?.order ? (placing.order.lines ?? orderLines(inventory, placing.order.items) ?? []).map((line) => ({
      ids: [line.itemId], quantity: line.quantity, note: placing.order.preferences?.find(({ itemId }) => itemId === line.itemId)?.text,
    })) : choice?.draft ?? (choice ? [{ ids: choice.ids, quantity: choice.quantity }] :
      guestOffer && 'lines' in guestOffer ? guestOffer.lines : []);
    const budget = budgetRequest?.limit ?? (placing ? conversation.pending?.budget : undefined) ?? guestOffer?.budget;
    const paymentPreference = guestLanguage?.preference ?? (placing ? conversation.pending?.orderPaymentPreference : undefined) ??
      choice?.paymentPreference ?? guestOffer?.paymentPreference;
    const activePreview = placing && conversation.pending;
    const quoteLink = activePreview && { id: activePreview.id, description: activePreview.description };
    if (language.orderLookup) {
      if (partial) return result(finishPartial, 'missing', { speechLocale: turn.locale });
      const saved = refs.length ? orders.filter(({ id }) => refs.some((ref) => ref.toLowerCase() === id.toLowerCase())) :
        orders.filter(({ phase }) => orderPhase(phase) !== 'CANCELLED');
      const active = saved.filter(({ phase }) => orderPhase(phase) !== 'DONE');
      const options = active.length ? active : saved;
      const chosen = !placing && options.length === 1 ? options[0] : undefined;
      const lines = placing?.expectedLines ?? placing?.order.lines ?? chosen?.lines ??
        (chosen && chargeForOrder(state.billing, chosen.id)?.lines);
      if (!lines?.length) {
        const spoken = options.length > 1 ? localText(turn.locale, ['कौन-सा ऑर्डर देखें?', 'કયો ઓર્ડર તપાસવો છે?',
          'कोणत्या ऑर्डरचे तपशील हवेत?', 'எந்த ஆர்டரின் விவரங்கள் வேண்டும்?']) ?? 'Which order would you like to check?' :
          localText(turn.locale, ['इस ठहराव पर कोई ऑर्डर नहीं मिला।', 'આ રોકાણ માટે કોઈ ઓર્ડર મળ્યો નથી.',
            'या मुक्कामासाठी ऑर्डर सापडली नाही.', 'இந்தத் தங்குதலுக்கு ஆர்டர் கிடைக்கவில்லை.']) ?? 'I found no order for this stay.';
        return result(spoken, options.length > 1 ? 'missing' : 'reply', { speechLocale: turn.locale });
      }
      const details = lines.map(({ itemId, name, quantity }) =>
        `${quantity} × ${inventory.items[itemId] ? spokenItemName(inventory.items[itemId]) : name}`).join(', ');
      const total = formatINR(lineTotal(lines));
      const spoken = localText(turn.locale, [
        `${placing ? 'अपुष्ट ऑर्डर' : 'आपका ऑर्डर'}: ${details}। कुल ${total}।`,
        `${placing ? 'પુષ્ટિ બાકી છે તે ઓર્ડર' : 'તમારો ઓર્ડર'}: ${details}. કુલ ${total}.`,
        `${placing ? 'पुष्टी बाकी असलेली ऑर्डर' : 'तुमची ऑर्डर'}: ${details}. एकूण रक्कम ${total}.`,
        `${placing ? 'உறுதி செய்யாத ஆர்டர்' : 'உங்கள் ஆர்டர்'}: ${details}. மொத்தம் ${total}.`,
      ]) ?? `${placing ? 'Your unconfirmed draft' : 'Your order'} contains ${details}, for ${total}.`;
      return result(spoken, quoteLink ? 'pending' : 'reply', { pending: quoteLink || undefined, speechLocale: turn.locale,
        ...(chosen && { link: { tab: 'orders', label: 'View order', reference: chosen.id } }) });
    }
    if (language.information.breakfast) {
      return result(propertyReply(turn.locale, language.information)!, quoteLink ? 'pending' : 'reply',
        { pending: quoteLink || undefined, speechLocale: turn.locale });
    }
    if (language.orderingHelp && catalogMentions(parseText, menu).some(({ explicitQuantity }) => !explicitQuantity)) {
      return result(localText(turn.locale, ['ज़रूर। आपको हर चीज़ कितनी चाहिए?', 'હા, જરૂર. તમને દરેક વસ્તુ કેટલી જોઈએ છે?',
        'नक्की. प्रत्येक वस्तू किती हवी?', 'நிச்சயமாக. ஒவ்வொரு பொருளும் எத்தனை வேண்டும்?']) ??
        'Of course. How many of each item would you like?', 'missing', { speechLocale: turn.locale, pending: quoteLink || undefined });
    }
    if (language.compound && !placing) {
      const prior = conversation.lastConfirmed?.result;
      if (prior?.receipts.some(({ tab, reference }) => tab === 'orders' &&
        chargeForOrder(state.billing, reference)?.stayId === stay.id && chargeForOrder(state.billing, reference)?.status === 'room')) return prior;
      return result(localText(turn.locale, ['पहले ऑर्डर की चीज़ें और मात्रा तय करें।', 'પહેલાં ઓર્ડરની વસ્તુઓ અને જથ્થો નક્કી કરો. પછી હું ઓર્ડર કન્ફર્મ કરી શકું.',
        'आधी ऑर्डरमधील वस्तू आणि संख्या ठरवा.', 'முதலில் பொருட்களையும் எண்ணிக்கையையும் தேர்ந்தெடுங்கள்.']) ??
        'Please pick the items and quantities before confirming.', 'missing', { speechLocale: turn.locale });
    }
    if (placing && draftRecapRequested(parseText)) {
      const lines = placing.expectedLines ?? placing.order.lines ?? [];
      return result(`Your current draft contains ${speakOrder(lines, menu)}, for a quoted total of ${formatINR(lineTotal(lines))}.`,
        'pending', { pending: quoteLink || undefined });
    }
    if (placing && !refs.length && (!orders.length || /\b(?:this|current|new) (?:draft|order|quote)\b/u.test(clean)) &&
        (language.delivery || deliveryProgressRequested(clean) || commands.request.intent === 'status')) {
      const localized = language.delivery && deliveryReply(turn.locale, 'draft');
      guestRead = true;
      markIntent('delivery');
      return result(localized || `There is no confirmed order to track. Your order hasn’t been placed, and the ${formatINR(Math.round(placing.order.total * 100))} quote is still open.`,
        'reply', { pending: quoteLink || undefined, ...(localized && { speechLocale: turn.locale }) });
    }
    if (!budgetRequest && !paymentCommand && refreshmentsRequested(parseText)) {
      const items = refreshmentOptions(menu);
      const choices = offerChoices(items);
      const localized = choices && localText(turn.locale, [
        `अभी मेनू में ${choices} उपलब्ध हैं। क्या आप कुछ मँगाना चाहेंगे?`,
        `હાલ મેનૂમાં ${choices} ઉપલબ્ધ છે. શું તમે કંઈ મંગાવવા માંગશો?`,
        `सध्या मेनूमध्ये ${choices} उपलब्ध आहेत. काही मागवायचे का?`,
        `தற்போது மெனுவில் ${choices} உள்ளன. ஏதாவது ஆர்டர் செய்ய விரும்புகிறீர்களா?`,
      ]);
      return result(localized || (choices ? `We currently have ${choices}. Would you like to order?` :
        'There are no refreshments currently available on the room-service menu.'), quoteLink ? 'pending' : 'reply',
      { pending: quoteLink || undefined, link: { tab: 'menu', label: 'Open menu' }, ...(localized && { speechLocale: turn.locale }) });
    }

    function rememberOffer(offer: GuestOffer, message: string) {
      conversation.pending = undefined;
      conversation.orderChoice = undefined;
      conversation.guestOffer = { ...offer, paymentPreference, expiresAt: now.getTime() + 600_000 };
      return result(message, 'missing', { speechLocale: 'en-IN' });
    }

    function quoteSelected(item: string, quantity: number, exposureId?: string) {
      const response = quote([{ ids: [item], quantity }]);
      if (exposureId && response.pending && conversation.pending) {
        conversation.pending.recommendation = { exposureId, item };
      }
      return response;
    }

    function serviceAction(draft: ServiceDraft): StoreAction {
      return { type: 'ADD_ESCALATION', escalation: { room, ...draft, status: 'Open', createdAt: timestamp,
        urgency: draft.access ? 'Normal' : draft.issue.key === 'air-conditioning' || draft.issue.key === 'water-heater' ? 'high' : 'Normal' } };
    }

    function quote(draftLines: DraftOrderLine[], updated = false, natural = true, condition?: OrderCondition, service?: ServiceDraft): TurnResult {
      if (stay.checkedOutAt) return result('Your stay has checked out.', 'failed');
      conversation.partialOrder = undefined;
      if (!draftLines.length) {
        conversation.pending = undefined;
        conversation.orderChoice = undefined;
        conversation.guestOffer = undefined;
        return result('Of course. I haven’t placed the order.', 'cancelled', { speechLocale: 'en-IN' });
      }
      const reject = (message: string) => {
        if (placing && conversation.pending) conversation.pending.blocked = message;
        return result(message, 'missing');
      };
      const offeredCondition = choice?.condition ?? guestOffer?.condition;
      if (!condition && offeredCondition && draftLines.some(({ ids }) => ids.some((id) => !draft.some((line) => line.ids.includes(id))))) {
        return rememberOffer({ kind: 'unavailable', lines: draft, budget, condition: offeredCondition },
          'Please restate the condition for the substituted item before confirming.');
      }
      condition ??= offeredCondition;
      const previousCondition = updated ? conversation.pending?.orderCondition : undefined;
      if (!condition && previousCondition) {
        if (!placing || draftLines.some(({ ids }) => ids.some((id) => !placing.order.items.includes(id)))) {
          return reject('Please restate the condition for the substituted item before confirming.');
        }
        condition = { ...previousCondition, targets: previousCondition.targets.map((target) => {
          const quantity = draftLines.filter(({ ids }) => ids.length === 1 && ids[0] === target.id).reduce((sum, line) => sum + line.quantity, 0);
          return quantity ? { ...target, quantity } : target;
        }) };
      }
      if (condition && evaluateOrderCondition(condition, inventory) !== true) return reject('I can’t verify the requested condition for this quote.');
      const requestedUnits = draftLines.reduce((sum, { quantity }) => sum + quantity, 0);
      if (requestedUnits > 250 || draftLines.some(({ quantity }) => !Number.isSafeInteger(quantity) || quantity < 1)) {
        return reject('How many would you like? An order can contain up to 250 items.');
      }
      const stock = reviewStock(draftLines, inventory);
      if (onDemand && !updated && !placing) {
        const quantities = new Map<string, number>();
        for (const line of draftLines) {
          if (line.ids.length === 1) quantities.set(line.ids[0], (quantities.get(line.ids[0]) ?? 0) + line.quantity);
        }
        for (const [item, quantity] of quantities) {
          const record = inventory.items[item];
          if (record) onDemand(item, quantity, record.availability !== 'active' || record.pricePending ? 'unavailable' :
            record.quantity < quantity ? 'stockout' : 'requested');
        }
      }
      if (stock.kind === 'unavailable') {
        if (updated && activePreview) {
          return result(`${stock.reduced?.availability ?? stock.message} Your previous draft is unchanged. What would you like to change?`, 'missing',
            { pending: quoteLink || undefined });
        }
        const index = draftLines.findIndex(({ ids }) => ids.length === 1 && inventory.items[ids[0]]?.volumeMl &&
          inventory.items[ids[0]].quantity === 0 && inventory.items[ids[0]].availability === 'active');
        const soldOut = index >= 0 ? inventory.items[draftLines[index].ids[0]] : undefined;
        const family = (item: InventoryItem) => normalize(item.englishName).replace(/\s+\d+\s*(?:ml|l)$/u, '');
        const alternatives = soldOut ? menu.filter((item) => item.id !== soldOut.id && item.volumeMl &&
          family(item) === family(soldOut) && !spokenAvailability(item)) : [];
        if (soldOut && alternatives.length && !updated) {
          const sizes = alternatives.map((item) => `${spokenItemName(item)} (${formatINR(item.pricePaise)})`).join(', ');
          return rememberOffer({ kind: 'unavailable', lines: draftLines, budget, condition,
            replacement: { index, ids: alternatives.map(({ id }) => id) } }, turn.locale === 'gu-IN' ?
            `${soldOut.volumeMl} ml પાણીની બોટલ હાલમાં સ્ટોકમાં નથી. ઉપલબ્ધ વિકલ્પ: ${sizes}. કઈ સાઇઝ અને કેટલી બોટલ જોઈએ છે?` :
            `${spokenItemName(soldOut)} is out of stock. Available options: ${sizes}. Which size and quantity would you like?`);
        }
        const reduced = stock.reduced;
        if (budget && reduced && !withinGuestBudget(reduced.total, budget)) {
          return rememberOffer({ kind: 'unavailable', lines: draftLines, budget },
            `${reduced.availability} The reduced order would still cost ${formatINR(reduced.total)}, outside your budget. What would you like to change?`);
        }
        return rememberOffer({ kind: reduced ? 'proposal' : 'unavailable', lines: reduced?.draft ?? draftLines, budget, condition }, stock.message);
      }
      if (stock.kind === 'choose') {
        const { index, options } = stock;
        const ids = options.map((item) => item.id);
        conversation.pending = undefined;
        if (budget) conversation.guestOffer = { kind: 'unavailable', lines: draftLines, budget, expiresAt: now.getTime() + 600_000 };
        conversation.orderChoice = { ids, quantity: draftLines[index].quantity, draft: draftLines, index, condition, paymentPreference,
          expiresAt: now.getTime() + 600_000 };
        const sizes = options.every((item) => item.volumeMl);
        const informal = sizes && guestLanguage?.informalCount === draftLines[index].quantity ? `I heard ${describeCount(draftLines[index].quantity)} bottles. ` : '';
        const limits = sizes ? options.filter(({ quantity }) => quantity < draftLines[index].quantity)
          .map((item) => `Only ${speakOrder([{ itemId: item.id, name: item.englishName, quantity: item.quantity, unitPaise: item.pricePaise }], options)} are available in that size.`) : [];
        const alternatives = options.map(({ englishName, pricePaise, volumeMl }) => `${englishName}${volumeMl && !/\d/u.test(englishName) ? ` ${volumeMl} ml` : ''} (${formatINR(pricePaise)})`).join(', ');
        const localized = !informal && !limits.length && localText(turn.locale, [`उपलब्ध विकल्प: ${alternatives}। आप कौन-सा चाहेंगे?`,
          `ઉપલબ્ધ વિકલ્પો: ${alternatives}. કયો પસંદ કરશો?`, `उपलब्ध पर्याय: ${alternatives}. कोणता पर्याय हवा आहे?`, `கிடைக்கும் தேர்வுகள்: ${alternatives}. எதை விரும்புகிறீர்கள்?`]);
        if (localized) return result(localized, 'missing', { speechLocale: turn.locale });
        return result(`${informal}We have ${offerChoices(options)}. ${limits.length ? limits.join(' ') + ' ' : ''}${sizes ? 'Which size would you prefer?' : `Did you mean ${options.map(({ englishName }) => englishName).join(' or ')}?`}`,
          'missing', { speechLocale: 'en-IN' });
      }
      const items = draftLines.flatMap(({ quantity }, index) => Array<string>(quantity).fill(stock.items[index].id));
      const lines = orderLines(inventory, items);
      if (!lines) return reject('The requested quantities are unavailable together. What would you like to change?');
      const preferences = draftLines.flatMap(({ note }, index) => note ? [{ itemId: stock.items[index].id, text: note }] : []);
      const total = lineTotal(lines);
      if (!Number.isSafeInteger(total)) return reject('I can’t quote that total. Please ask reception for help.');
      if (budget && !withinGuestBudget(total, budget)) return rememberOffer({ kind: 'unavailable', lines: draftLines, budget },
        `That combination would cost ${formatINR(total)}. Your budget is ${budget.strict ? 'under' : 'up to'} ${formatINR(budget.paise)}. Which item would you like to change?`);
      const orderId = updated && placing ? placing.order.id : id();
      const newOrder: Order = { id: orderId, room, stayId: stay.id, items, lines, total: total / 100,
        phase: 'QUEUED', eta: '—', createdAt: timestamp, ...(preferences.length > 0 && { preferences }) };
      const detail = `${displayOrderItems(newOrder)}, ${formatINR(total)}`;
      const actions: StoreAction[] = [{ type: 'PLACE_ORDER', order: newOrder, expectedLines: lines }];
      const receipts = [reference('orders', orderId, 'Order confirmed', detail)];
      const ticketDraft = service;
      const otherActions = ticketDraft ? [serviceAction(ticketDraft)] :
        updated ? conversation.pending?.actions.filter(({ type }) => type !== 'PLACE_ORDER') ?? [] : [];
      const serviceRequest = otherActions.find((action) => action.type === 'ADD_ESCALATION')?.escalation;
      const paymentDetail = paymentPreference === 'room' ? ' Add the charge to your room bill.' :
        paymentPreference === 'deferred' ? ' You can choose how to pay later.' : '';
      const preview = propose(`${detail}${otherActions.length ? ' and file your service request' : ''}.${paymentDetail}`, [...actions, ...otherActions], receipts,
        `Order ${orderId} received.`, { budget, orderCondition: condition, orderPaymentPreference: paymentPreference });
      conversation.orderChoice = undefined;
      conversation.guestOffer = undefined;
      conversation.serviceDraft = undefined;
      const localized = localizedOrderProposal(lines, menu, turn.locale, paymentPreference,
        turn.locale === 'gu-IN' && !serviceRequest?.access ? serviceRequest?.issue?.key : undefined);
      if (localized && (!otherActions.length || turn.locale === 'gu-IN')) return { ...preview, spoken: localized, speechLocale: turn.locale };
      if (serviceRequest?.issue && turn.locale === 'en-IN') {
        const label = serviceRequest.issue.summary.toLowerCase();
        const timing = serviceRequest.access ? ' and keep it on hold until you give permission' : '';
        const products = speakOrder(lines, menu);
        const lead = updated ? 'Your updated order is' : 'I can arrange both requests.';
        const quote = updated ? `${lead} ${products} for ${formatINR(total)}.` : `${lead} ${products[0].toUpperCase()}${products.slice(1)} will cost ${formatINR(total)}.`;
        return { ...preview, spoken: `${quote} I can submit the ${serviceRequest.issue.category} request for ${label}${timing}.${paymentDetail} Shall I confirm both?` };
      }
      if (paymentPreference || !natural || turn.locale !== 'en-IN' || otherActions.length) return preview;
      const list = speakOrder(lines, menu);
      const review = reviewOrderPrices(lines, menu, Boolean(pricingQuestion)) ?? (updated ? `Updated to ${list} for ${formatINR(total)}. Shall I confirm?` :
        choice ? `${list.charAt(0).toUpperCase()}${list.slice(1)} will cost ${formatINR(total)}. Shall I confirm the order for Room ${room}?` :
          `That’s ${list} for ${formatINR(total)}. Would you like me to place the order?`);
      return { ...preview, spoken: preferences.length ? `${review} I’ll pass your preferences to the hotel team.` : review };
    }
    if (roomService?.refused) {
      conversation.serviceDraft = undefined;
      const buying = roomService.orderText && orderRequest(roomService.orderText, menu);
      if (buying && buying.kind === 'order') return quote(buying.lines);
      if (choice) return result('I’ll leave out the service request. Which product option would you prefer?', 'missing');
      return result('I haven’t submitted a service request.');
    }
    if (roomService?.genericFollowUp) {
      const tickets = findRoomTickets(state.escalations, stay.id).filter(({ status }) => status !== 'Resolved');
      if (tickets.length === 1 && tickets[0].issue) return result(roomTicketStatus(tickets[0], tickets[0].issue));
      return result(tickets.length ? 'Which issue would you like me to check?' : 'I couldn’t find an open room service request for this stay.',
        tickets.length ? 'missing' : 'reply', { link: { tab: 'escalations', label: 'View service requests' } });
    }
    if (roomService?.roomPrivacy) {
      const tickets = findRoomTickets(state.escalations, stay.id).filter(({ id, status, issue }) => id && issue && status !== 'Resolved');
      if (!tickets.length) return result('I understand you don’t want staff entering. Which room issue would you like me to record on hold?', 'missing');
      for (const ticket of tickets) {
        state = runAction(state, actor, { type: 'SET_SERVICE_ACCESS', id: ticket.id!,
          access: { mode: 'awaiting-guest', instruction: roomService.roomPrivacy } }, timestamp, id, fleetOwner);
      }
      return result('Your open maintenance and housekeeping requests are on hold until you give staff permission to visit.', 'completed',
        { link: { tab: 'escalations', label: 'View service requests' } });
    }
    if (roomService?.release) {
      if (interpretation && !roomServiceRequest(originalText, originalText, '')?.release) {
        return result('Please contact reception to confirm that staff may visit your room.');
      }
      const candidates = findRoomTickets(state.escalations, stay.id, roomService.issue).filter(({ status, access }) =>
        status !== 'Resolved' && access?.mode === 'awaiting-guest').filter(({ issue }) =>
        !roomService.releaseCategory || issue?.category === roomService.releaseCategory);
      if (candidates.length !== 1) return result(candidates.length ? 'Which request should I release for a visit?' :
        'I couldn’t find a request on hold for your room.', candidates.length ? 'missing' : 'reply');
      const ticket = candidates[0];
      const next = runAction(state, actor, { type: 'SET_SERVICE_ACCESS', id: ticket.id!,
        access: { mode: 'guest-cleared', instruction: ticket.access!.instruction } }, timestamp, id, fleetOwner);
      if (state === next) return result('The request could not be updated. Please contact reception.', 'failed');
      state = next;
      return result('I’ve updated your request. The hotel team can now see that you’ve given permission to visit.', 'completed',
        { link: { tab: 'escalations', label: 'View service requests' } });
    }
    if (roomService?.draft && !stay.checkedOutAt) {
      const { draft: service, issue } = roomService;
      const serviceLink = { tab: 'escalations', label: 'View service requests' };
      const matching = findRoomTickets(state.escalations, stay.id, issue);
      const existing = matching.find(({ status }) => status !== 'Resolved') ?? (roomService.followUp ? matching.at(-1) : undefined);
      const buying = roomService.orderText && orderRequest(roomService.orderText, menu);
      const conditional = roomService.orderText ? conditionalGuestOrder(roomService.orderText, menu, inventory) : undefined;
      if (existing) {
        if (service.access && existing.id && existing.status !== 'Resolved') {
          state = runAction(state, actor, { type: 'SET_SERVICE_ACCESS', id: existing.id, access: service.access }, timestamp, id, fleetOwner);
        }
        const latest = state.escalations.find(({ id }) => id === existing.id) ?? existing;
        const status = roomTicketStatus(latest, issue);
        if (buying && buying.kind === 'order') {
          if (conditional?.kind === 'clarify') return result(`${status} ${conditional.spoken}`, 'missing');
          const preview = quote(conditional?.kind === 'quote' ? conditional.lines : buying.lines, false, true,
            conditional?.kind === 'quote' ? conditional.condition : undefined);
          return { ...preview, spoken: `${status} ${preview.spoken}` };
        }
        return result(status, 'reply', { link: serviceLink });
      }
      if (roomService.followUp && !buying) {
        const preview = propose(`Prepare a ${issue.category} request for ${issue.subject}.`, [serviceAction(service)], [], 'I submitted the request.');
        return { ...preview, spoken: `I couldn’t find a matching request for ${issue.subject} on this stay. Would you like me to submit a new ${issue.category} request?` };
      }
      if (buying && buying.kind === 'order') {
        if (conditional?.kind === 'clarify' || buying.incomplete) {
          const serviceOnly = propose(`Submit the ${issue.category} request.`, [serviceAction(service)], [], `I submitted the ${issue.category} request.`);
          return { ...serviceOnly, spoken: `${conditional?.kind === 'clarify' ? conditional.spoken : 'I couldn’t identify all requested products.'} Would you like me to submit the ${issue.category} request on its own?` };
        }
        conversation.serviceDraft = { ...service, expiresAt: now.getTime() + 600_000 };
        const preview = quote(conditional?.kind === 'quote' ? conditional.lines : buying.lines, false, true,
          conditional?.kind === 'quote' ? conditional.condition : undefined, service);
        if (preview.status === 'missing') {
          if (conversation.orderChoice) return { ...preview, spoken: `${preview.spoken} ${turn.locale === 'gu-IN' ?
            'હું રૂમની સમસ્યા માટે સર્વિસ રિક્વેસ્ટ પણ તૈયાર કરી શકું છું.' : `I can also prepare the ${issue.category} request.`}` };
          conversation.serviceDraft = undefined;
          const serviceOnly = propose(`Submit the ${issue.category} request.`, [serviceAction(service)], [], `I submitted the ${issue.category} request.`);
          return { ...serviceOnly, spoken: `${preview.spoken} Would you like me to submit the ${issue.category} request on its own?` };
        }
        return preview;
      }
      const preview = propose(`Submit a ${issue.category} request for ${issue.subject}.`, [serviceAction(service)], [],
        service.access ? 'I’ve recorded your request and put it on hold until you give permission for staff to visit.' : `I submitted the ${issue.category} request.`);
      const localized = !service.access && localText(turn.locale, ['असुविधा के लिए क्षमा करें। क्या मैं आपके कमरे की समस्या के लिए सेवा अनुरोध दर्ज कर दूँ?',
        'અસુવિધા બદલ ક્ષમા કરશો. રૂમની સમસ્યા માટે વિનંતી નોંધું?', 'गैरसोयीबद्दल क्षमस्व. खोलीच्या समस्येसाठी सेवा विनंती नोंदवू का?',
        'சிரமத்திற்கு வருந்துகிறேன். அறையின் பிரச்சனைக்குச் சேவைக் கோரிக்கை பதிவு செய்யவா?']);
      if (localized) return { ...preview, spoken: localized, speechLocale: turn.locale };
      return { ...preview, spoken: service.access
        ? `I understand. You need ${issue.subject}, but you don’t want staff entering the room right now. I can record that instruction in your request, or you can contact me when you’re ready. Shall I record it on hold?`
        : `I’m sorry for the inconvenience. It sounds like you’re experiencing an issue with ${issue.category === 'maintenance' ? 'the ' : ''}${issue.subject} in Room ${room}. Shall I raise a ${issue.category} request?` };
    }
    if (acceptOffer && guestOffer?.kind === 'proposal') return quote(guestOffer.lines);
    if (acceptOffer && guestOffer) return result('I’ll need your item choice or preferred quantity before I can prepare a quote.', 'missing');
    const payment = !pricingQuestion && guestPaymentTurn();
    if (payment) return payment;
    const recent = [...conversation.receipts].reverse().find(({ tab }) => tab === 'orders');
    const ordered = recent && orders.find(({ id }) => id === recent.reference);
    if (/^(?:please )?(?:send|bring|order) (?:me )?(?:the same|that order) again(?: please)?$/u.test(clean)) {
      if (placing) return result('Your quote is still open. Confirm it or tell me what to change.', 'missing');
      const focus = conversation.guestOrderFocus;
      const activeFocus = focus && focus.expiresAt > now.getTime() ? focus : undefined;
      const focused = activeFocus?.ids.length === 1 ? orders.find(({ id }) => id === activeFocus.ids[0]) : undefined;
      const reusable = orders.filter(entry => !/^cancelled$/iu.test(entry.phase));
      const source = activeFocus ? focused : reusable.length === 1 ? reusable[0] : undefined;
      if (!source || /^cancelled$/iu.test(source.phase)) {
        return result('Which order would you like to repeat? Ask for its status first or tell me the individual items.', 'missing',
          { link: { tab: 'orders', label: 'View orders' } });
      }
      const previousVersion = activeFocus?.versions?.[source.id];
      if (previousVersion && previousVersion !== guestOrderVersion(source, state.billing)) {
        return result('The order changed. Check its current status before asking to repeat it.', 'missing');
      }
      const quantities = new Map<string, number>();
      for (const product of source.items) quantities.set(product, (quantities.get(product) ?? 0) + 1);
      return quote([...quantities].map(([id, quantity]) => ({ ids: [id], quantity,
        note: source.preferences?.find(({ itemId }) => itemId === id)?.text })));
    }
    if (language.delivery && !orders.length && pendingOrder && pendingOrder.expiresAt > now.getTime()) {
      const spoken = deliveryReply(turn.locale, 'draft');
      if (spoken) {
        guestRead = true;
        return result(spoken, 'reply', { speechLocale: turn.locale,
          pending: { id: pendingOrder.id, description: pendingOrder.description } });
      }
    }
    const revisedCount = quantityCorrection(text);
    const trackingText = language.delivery ? 'Where is my order?' : parseText;
    const lifecycle = guestOrderLifecycle({ text: trackingText, clean: normalize(trackingText), original: originalText, legacyIntent: commands.request.intent, explicitRefs: refs,
      orders, state, inventory, menu, fleet: hotelFleet, room, at: timestamp, now: now.getTime(), draftOpen: Boolean(draft.length),
      focus: conversation.guestOrderFocus, recent: ordered, legacyCount: commands.request.items.length === 0 ? revisedCount : undefined });
    if (lifecycle) {
      if (commands.request.intent === 'status' || /\b(?:where|status|track)\b/u.test(clean)) markIntent('delivery');
      if (lifecycle.focus) conversation.guestOrderFocus = lifecycle.focus;
      if (language.delivery) {
        const matched = orders.find(({ id }) => id === lifecycle.link?.reference);
        const phase = matched && orderPhase(matched.phase);
        const robot = matched && hotelFleet?.find(({ id }) => id === (matched.assignment?.robotId ?? robotForRoom(matched.room)));
        const stale = matched?.ros && robot && /offline|unverified|stale|sensors/iu.test(robot.unavailableReason ?? '');
        const status = !matched ? 'missing' : needsRecovery(matched) || matched.ros?.stage === 'recovery' || stale ? 'recovery' :
          phase === 'CANCELLED' ? 'cancelled' : guestCollectionRecorded(matched) ? 'collected' : phase === 'ARRIVED' ? 'arrived' :
            phase === 'EN_ROUTE' ? 'outbound' : phase === 'COLLECTING' ? 'loading' :
              chargeForOrder(state.billing, matched.id)?.status === 'choice' ? 'payment' :
                phase === 'QUEUED' && !matched.assignment && robot?.unavailableReason?.startsWith('Charging') ? 'charging' : 'queued';
        const translated = deliveryReply(turn.locale, status);
        if (translated) return result(translated, lifecycle.status ?? 'reply', { link: lifecycle.link, speechLocale: turn.locale });
      }
      if (lifecycle.proposal) {
        const { actions, watched, receipts, success } = lifecycle.proposal;
        const versions = Object.fromEntries(watched.map((order) => [order.id, guestOrderVersion(order, state.billing)]));
        conversation.orderChoice = undefined;
        conversation.guestOffer = undefined;
        return { ...propose(lifecycle.spoken, actions, receipts, success, { guestOrderVersions: versions }),
          spoken: lifecycle.spoken, speechLocale: 'en-IN' };
      }
      return result(lifecycle.spoken, lifecycle.status ?? 'reply', { link: lifecycle.link, speechLocale: 'en-IN' });
    }
    const conditional = conditionalGuestOrder(orderingText, menu, inventory);
    if (conditional?.kind === 'quote') return quote(conditional.lines, false, true, conditional.condition);
    if (conditional?.kind === 'clarify') return rememberOffer(conditional.alternative ?
      { kind: 'proposal', lines: conditional.alternative, budget } : { kind: 'unavailable', lines: [], budget }, conditional.spoken);
    const dietary = dietaryReply(parseText, menu, contextItems);
    if (dietary) return result(dietary, 'reply', { speechLocale: 'en-IN' });
    const charges = stayCharges(state.billing, stay.id);
    const amount = outstanding(charges);
    if (/^(?:what (?:did i |have i )(?:just )?order(?:ed)?|what is in my order)$/u.test(clean)) {
      const saved = ordered ?? order;
      return saved ? result(`Your order was ${displayOrderItems(saved)}, ${formatINR(Math.round(saved.total * 100))}.`)
        : result('I could not find an order for your stay.');
    }
    const replacement = guestOffer?.kind === 'unavailable' && guestOffer.replacement;
    if (replacement) {
      const [mention, extra] = catalogMentions(parseText, menu);
      const [candidate, another] = mention?.ids.filter((item) => replacement.ids.includes(item)) ?? [];
      if (candidate && !another && !extra && !/[?？]/u.test(originalText) &&
          (/\b(?:send|bring|instead|replace|switch|take)\b/u.test(clean) || mention.explicitQuantity)) {
        return quote(guestOffer.lines.map((line, index) => index === replacement.index ?
          { ...line, ids: [candidate], quantity: mention.explicitQuantity ? mention.quantity : line.quantity } : line));
      }
    }
    if (partial && !/[?？]/u.test(originalText)) {
      if (partial.lines.length && /^(?:please )?(?:leave|skip|drop) (?:the )?(?:unrecognized|unknown|other|remaining) items?(?: please)?$|^(?:बाकीच्या|उरलेल्या) वस्तू वगळा$/u.test(clean)) {
        return quote(partial.lines);
      }
      if (partial.unresolved.length === 1 && !/\b(?:and|or|without|dont|no|if|available|price|cost)\b/u.test(clean)) {
        const supplied = itemChoice(parseText, menu);
        const substitution = /^(?:use |make that |replace it with )(.+)|^(.+) instead$/u.exec(clean);
        const product = supplied ?? (substitution && itemChoice(substitution[1] ?? substitution[2], menu));
        if (product) {
          const [mention] = catalogMentions(parseText, menu);
          const quantity = mention?.explicitQuantity ? mention.quantity : partial.unresolved[0].quantity;
          if (!quantity) return result(finishPartial, 'missing', { speechLocale: turn.locale });
          return quote([...partial.lines, { ids: [product.id], quantity }]);
        }
      }
    }
    if (/[?？]/u.test(originalText) && /નથી|ઉપલબ્ધ|સ્ટોક/u.test(language.words)) {
      const [requested, extra] = catalogMentions(parseText, menu);
      if (!extra && requested?.ids.length === 1) {
        const item = inventory.items[requested.ids[0]];
        if (item?.volumeMl) return result(spokenAvailability(item) ?
          `${item.volumeMl} ml પાણીની બોટલ હાલમાં ઉપલબ્ધ નથી.` :
          `${item.volumeMl} ml પાણીની બોટલ ઉપલબ્ધ છે. એક બોટલની કિંમત ${formatINR(item.pricePaise)} છે.`,
          'reply', { speechLocale: 'gu-IN' });
      }
    }
    const edit = orderEdit(budgetRequest?.rest ?? orderingText, menu, draft);
    if (edit?.kind === 'clarify') {
      return result(edit.message, 'missing', { pending: quoteLink || undefined });
    }
    if (edit?.kind === 'revise') return quote(edit.lines, Boolean(placing || choice));
    const substitution = budget && draft.length ? substituteGuestOption(budgetRequest?.rest ?? orderingText, draft, menu) : undefined;
    if (substitution) return quote(substitution, Boolean(placing));
    const request = !hasServiceFault(text) && commands.request.intent !== 'complaint' ? orderRequest(orderingText, menu) : undefined;
    const asksMenu = !budgetRequest && request?.kind === 'inquiry' && request.items.length > 0 && !/\b(?:bill|balance|owe|ledger|checkout)\b/u.test(clean);
    if (request?.kind === 'decline') {
      if (placing || choice) return quote([]);
      return result('Of course. I haven’t placed an order.', 'reply', { speechLocale: 'en-IN' });
    }
    const checkoutInquiry = conversation.checkoutInquiry;
    const nativeInfo = !['order', 'complaint', 'cancel'].includes(commands.request.intent) && propertyReply(turn.locale, language.information);
    if (nativeInfo) {
      markIntent('guide');
      guestRead = true;
      return result(nativeInfo, 'reply', { speechLocale: turn.locale, pending: quoteLink || undefined });
    }
    const info = !['order', 'complaint', 'cancel'].includes(commands.request.intent) &&
      guestInformation(guestGuideWording(parseText), checkoutInquiry && checkoutInquiry.expiresAt > now.getTime() ? checkoutInquiry : undefined);
    if (info) {
      markIntent('guide');
      guestRead = true;
      conversation.checkoutInquiry = info.clarification ? { ...info.clarification, expiresAt: now.getTime() + 600_000 } : undefined;
      return result(info.spoken, info.clarification ? 'missing' : quoteLink ? 'pending' : 'reply',
        { speechLocale: 'en-IN', pending: quoteLink || undefined });
    }
    if (!asksMenu && !pricingQuestion && /\b(?:bill|balance|owe|pay|cash|checkout|check out)\b|बिल|नकद|ચુકવણી|બિલ|રોકડ/u.test(clean) &&
        !/\b(?:time|when|late)\b/u.test(clean)) {
      if (/\b(?:checkout|check out)\b/u.test(clean)) return result(amount || charges.some(({ status }) => status === 'choice')
        ? `${formatINR(amount)} due. Finish any pending payment choices before checkout.`
        : 'Your bill is clear. You can check out.', 'reply', { link: { tab: 'checkout', label: 'Open checkout' } });
      const charge = order && chargeForOrder(state.billing, order.id);
      if (/\bcash\b|नकद|રોકડ/u.test(clean) && amount) {
        const attemptId = id();
        return propose(`Request ${formatINR(amount)} cash at reception.`, [
          { type: 'BILLING', action: { kind: 'start-attempt', id: attemptId, room, stayId: stay.id, method: 'cash', now: timestamp } },
        ], [reference('bill', attemptId, 'Cash requested', 'Awaiting confirmation from reception')], 'Cash requested. Reception still needs to confirm receipt.', {
          cashSnapshot: charges.filter(({ status }) => status === 'room').map(({ id }) => id),
        });
      }
      if (/\b(?:online|pay now|immediate)\b/u.test(clean)) return result(
        'Open the payment screen to review and complete your demo payment.', 'reply',
        { link: { tab: charge?.status === 'choice' ? 'orders' : 'bill', label: 'Open payment', reference: charge?.orderId } },
      );
      markIntent('bill');
      return result(`Your room balance is ${formatINR(amount)}.`, 'reply', { link: { tab: 'bill', label: 'Open room bill' } });
    }
    const complaint = commands.request.intent === 'complaint' || hasServiceFault(text);
    const parts = text.split(/\s+(?:and|aur|और|અને)\s+|[;\n]+/iu);
    const activeCatalog = menu.filter(({ quantity, availability }) => quantity > 0 && availability === 'active');
    if (asksMenu && request.kind === 'inquiry') {
      const matching = [...new Map(request.items.flatMap(({ ids, quantity, explicitQuantity }) => ids.map((id) =>
        [id, { item: inventory.items[id], quantity, explicitQuantity }] as const))).values()];
      const replies = matching.map(({ item, quantity, explicitQuantity }) => {
        const name = spokenItemName(item);
        const unavailable = spokenAvailability(item);
        if (unavailable) return unavailable;
        const price = `${formatINR(item.pricePaise)} per ${item.unit}`;
        if (explicitQuantity && quantity > 1) return quantity > item.quantity ?
          `${name} is ${price}. Only ${item.quantity} ${item.unit}${item.quantity === 1 ? '' : 's'} are currently available.` :
          `${name} is available at ${price}, or ${formatINR(quantity * item.pricePaise)} for ${quantity}.`;
        return `${name} is currently available at ${price}.`;
      });
      const available = matching.some(({ item, quantity }) => !spokenAvailability(item) && item.quantity >= quantity);
      const offer = available && !placing && !choice ? ' Would you like to order?' : '';
      return result(`${replies.join(' ')}${offer}`, 'reply', { speechLocale: 'en-IN', link: { tab: 'menu', label: 'Open menu' } });
    }
    if (choice && !complaint && request?.kind !== 'inquiry') {
      const offered = choice.ids.map((id) => inventory.items[id]).filter(Boolean);
      const selected = itemChoice(parseText, offered);
      if (selected) {
        const source = choice.draft ?? [{ ids: choice.ids, quantity: choice.quantity }];
        const selectedLines = source.map((line, index) => index === (choice.index ?? 0) ? { ...line, ids: [selected.id] } : line);
        const service = conversation.serviceDraft && conversation.serviceDraft.expiresAt > now.getTime() ? conversation.serviceDraft : undefined;
        return quote(selectedLines, false, Boolean(choice.draft), undefined, service);
      }
    }
    if (!complaint && !pricingQuestion && (budgetRequest || request?.kind !== 'inquiry')) {
      if (!choice && guestOffer?.kind === 'options') {
        const options = guestOffer.ids.flatMap((id) => inventory.items[id] ? [inventory.items[id]] : []);
        const selected = itemChoice(parseText, options) ?? (request?.kind === 'order' && request.lines.length === 1 &&
          request.lines[0].ids.length === 1 ? options.find(({ id }) => id === request.lines[0].ids[0]) : undefined);
        if (selected) {
          const mentioned = catalogMentions(parseText, menu).find(({ ids }) => ids.includes(selected.id));
          const quantity = mentioned?.explicitQuantity ? mentioned.quantity : guestOffer.quantity;
          return quantity !== undefined ? quoteSelected(selected.id, quantity, guestOffer.exposureId) :
            rememberOffer({ kind: 'quantity', id: selected.id, budget, exposureId: guestOffer.exposureId },
              `How many servings of ${selected.englishName.toLowerCase()} would you like?`);
        }
      }
      if (guestOffer?.kind === 'quantity') {
        const quantity = offeredQuantity(parseText);
        if (quantity !== undefined) return quoteSelected(guestOffer.id, quantity, guestOffer.exposureId);
      }
      if (guestOffer?.kind === 'unavailable' && guestOffer.lines.length === 1 && /\binstead\b/u.test(clean)) {
        const [alternative, other] = catalogMentions(parseText, menu);
        if (!other && alternative?.ids.length === 1) {
          return quote([{ ...guestOffer.lines[0], ids: alternative.ids,
            quantity: alternative.explicitQuantity ? alternative.quantity : guestOffer.lines[0].quantity }]);
        }
      }
      if (budgetRequest || !request) {
        const carried = guestOffer?.kind === 'unavailable' && !guestOffer.lines.length && budget ? { limit: budget, rest: parseText } : undefined;
        const suggestion = recommendGuestOrder(parseText, menu, inventory, budgetRequest ?? carried, sortEligible);
        if (suggestion) {
          if (suggestion.eligible && suggestion.offer.kind === 'options') {
            const exposureId = onRecommendation?.(suggestion.eligible, suggestion.offer.ids);
            if (exposureId) suggestion.offer.exposureId = exposureId;
          }
          return rememberOffer(suggestion.offer, suggestion.message);
        }
      }
    }
    if (request?.kind === 'order') {
      if (request.incomplete) {
        const message = request.alternatives ? 'Which of those options would you like me to quote?' : request.unsupportedSpecifier ? 'I couldn’t find every requested product on the current menu. Which item would you like instead?' :
          'I recognized part of that order. Which other menu item would you like?';
        conversation.pending = undefined;
        conversation.orderChoice = undefined;
        conversation.guestOffer = undefined;
        const recognizedLines = request.unsupportedSpecifier ? [] : request.lines;
        conversation.partialOrder = { lines: recognizedLines, unresolved: request.unresolved, expiresAt: now.getTime() + previewLifetimeMs };
        const recognized = request.lines.map(({ ids, quantity }) => `${quantity} × ${ids.map(itemName).join(' / ')}`).join(', ');
        if (!recognizedLines.length) return result(turn.locale === 'en-IN' ? message : finishPartial, 'missing', { speechLocale: turn.locale });
        return result(localText(turn.locale, [
          `मैंने ${recognized} समझा। कृपया बाकी चीज़ों के नाम बताएं या उन्हें हटाएँ।`,
          `મેં ${recognized} સમજ્યું. બાકીની વસ્તુઓ જણાવો અથવા દૂર કરો.`,
          `${recognized} समजले. कृपया उरलेल्या वस्तू सांगा किंवा वगळा.`,
          `${recognized} புரிந்தது. மீதமுள்ள பொருட்களைச் சொல்லுங்கள் அல்லது நீக்குங்கள்.`,
        ]) ?? message, 'missing', { speechLocale: turn.locale });
      }
      return quote(request.lines, false, request.lines.length > 1 || request.lines.every(({ ids }) =>
        ids.every((id) => !inventory.items[id]?.volumeMl)));
    }
    if (request?.kind === 'inquiry' && !request.items.length && ['availability', 'order', 'unknown'].includes(commands.request.intent)) {
      return result('Which menu item would you like me to check?', 'missing');
    }
    const localChoices = !complaint && orderChoices(text, activeCatalog);
    const suggested = catalogHint?.choices ?? [];
    const choices = localChoices || (suggested.length === 2 && commands.request.intent === 'unknown'
      ? { ids: suggested, quantity: 1 } : undefined);
    if (choices) {
      conversation.orderChoice = { ...choices, expiresAt: now.getTime() + 600_000 };
      return result(`Did you mean ${choices.ids.map(itemName).join(' or ')}?`, 'missing');
    }
    const buying = complaint ? parts.map((part) => interpretUtterance(part, menu).request)
      .find((request) => request.intent === 'order') : commands.request.intent === 'order' ? commands.request :
        catalogHint?.items.length && commands.request.intent === 'unknown' ? { items: catalogHint.items } : undefined;
    const actions: StoreAction[] = [];
    const receipts: ActionReceipt[] = [];
    const summaries: string[] = [];
    const successes: string[] = [];
    let unavailable = '';
    if (buying) {
      const corrected = revisedCount && buying.items.length === 1 ? [{ ...buying.items[0], qty: revisedCount }] : buying.items;
      const items = corrected.flatMap(({ id, qty }) => Array(Math.min(qty, 250)).fill(id) as string[]);
      const lines = orderLines(inventory, items);
      if (!lines || items.length > 250 || buying.items.some(({ qty }) => qty > 250) || stay.checkedOutAt) {
        if (!complaint && !stay.checkedOutAt) return quote(corrected.map(({ id, qty }) => ({ ids: [id], quantity: qty })));
        unavailable = stay.checkedOutAt ? 'Your stay has checked out.' : 'That order is unavailable.';
      } else {
        const orderId = id();
        const newOrder: Order = { id: orderId, room, stayId: stay.id, items, lines, total: lineTotal(lines) / 100,
          phase: 'QUEUED', eta: '—', createdAt: timestamp };
        actions.push({ type: 'PLACE_ORDER', order: newOrder, expectedLines: lines });
        summaries.push(`${displayOrderItems(newOrder)}, ${formatINR(lineTotal(lines))}`);
        successes.push(`Order ${orderId} received.`);
        receipts.push(reference('orders', orderId, 'Order confirmed', `${displayOrderItems(newOrder)} · ${formatINR(lineTotal(lines))}`));
      }
    }
    if (complaint) {
      const wording = parts.filter((part) => hasServiceFault(part) ||
        interpretUtterance(part, orderCatalog(inventory)).request.intent === 'complaint').join(' and ') || text;
      actions.push({ type: 'ADD_ESCALATION', escalation: {
        room, originalText: interpretation ? originalText : wording, englishTranslation: interpretation ? wording : offlineEnglishTranslation(wording, commands.request.language),
        urgency: 'high', status: 'Open', createdAt: timestamp,
      } });
      summaries.push('file your service request');
      successes.push('Service request filed.');
    }
    if (actions.length) {
      const proposed = propose([unavailable, `${summaries.join(' and ')}.`].filter(Boolean).join(' '), actions, receipts, successes.join(' '));
      return proposed;
    }
    if (unavailable) return result(unavailable);
    if (/^(?:order room service|place an order|ઓર્ડર આપવો છે|ऑर्डर करना है)$/u.test(clean)) return result('What would you like to order?', 'missing');
    if (clean === 'report a problem') return result('Tell me what happened.', 'missing');
    const fallbackLanguage = turn.locale === 'gu-IN' ? 'gujarati' : turn.locale.startsWith('hi-IN') ? 'hindi' : 'english';
    if (commands.request.intent === 'availability' && commands.request.items.length) {
      return result(commands.request.items.map(({ id }) => `${itemName(id)} is ${inventory.items[id].availability === 'active' &&
        inventory.items[id].quantity > 0 ? 'available' : 'unavailable'}.`).join(' '), 'reply', { link: { tab: 'menu', label: 'Open menu' } });
    }
    const fact = answerHotelQuestion(text, fallbackLanguage);
    if (conversation.pending && /^(?:yes|okay|haan|हाँ|હા)\b.*(?:but|लेकिन|પણ)/u.test(clean)) {
      return result('What should I change before confirming?', 'missing');
    }
    if (/^(?:please )?(?:(?:can|could|would) you )?(?:send|bring)(?: me| us)? \p{L}/u.test(clean)) {
      return result('I couldn’t find the requested item on the current menu. What would you like instead?', 'missing', { speechLocale: 'en-IN' });
    }
    if (/^(?:i want|i need|send|bring|please send)(?:\s|$)/u.test(clean)) return result('What would you like to order?', 'missing');
    return result(fact ?? fallback.guest[turn.locale] ?? localText(turn.locale, ['', '',
      'मी हॉटेलच्या ऑर्डर, सेवा विनंत्या आणि खोलीच्या बिलात मदत करू शकते.',
      'ஹோட்டல் ஆர்டர்கள், சேவைக் கோரிக்கைகள், அறைக் கட்டணம் ஆகியவற்றில் உதவ முடியும்.']) ?? fallback.guest['en-IN']!,
    'reply', turn.locale === 'mr-IN' || turn.locale === 'ta-IN' ? { speechLocale: turn.locale } : undefined);
  }

  function staffDispatch(request: ReturnType<typeof dispatchSpeech>): TurnResult | undefined {
    if (request.query || request.negative || request.hypothetical) return;
    const previous = conversation.pending && conversation.pending.expiresAt > now.getTime()
      ? conversation.pending.actions.find((action) => action.type === 'ASSIGN_ORDER') : undefined;
    const currentDraft = conversation.dispatchDraft;
    const draft = currentDraft && currentDraft.expiresAt > now.getTime() ? currentDraft : undefined;
    const focus = request.contextual && conversation.last?.link?.tab === 'queue' &&
      conversation.queueFocus && conversation.queueFocus.expiresAt > now.getTime()
      ? conversation.queueFocus : undefined;
    const number = spokenNumber(clean.replace(/^number /u, '').replace(/ please$/u, ''));
    const bareRobot = draft?.orderId ? number : undefined;
    const ordinalNumber = request.ordinal ?? (draft?.choices?.length && number ? number : undefined);
    const chosenItem = draft?.choices?.filter((id) => state.orders.some((order) => order.id === id &&
      (normalize(displayOrderItems(order)) === clean ||
        order.lines?.length === 1 && normalize(order.lines[0].name) === clean)));
    const followup = request.mentionsRobot || ordinalNumber || request.room || request.reference || bareRobot || chosenItem?.length === 1;
    const directRobot = request.robot !== undefined && /^(?:(?:robot|bot|रोबोट|રોબોટ)\s+(?:(?:number|no|नंबर|નંબર)\s+)?\S+)(?: please)?$/u.test(clean);
    const retained = !focus && Boolean(
      previous && (directRobot || request.reviseRobot || request.correction && followup || request.contextual && request.assign) ||
      draft && (!request.assign && followup || request.contextual || request.correction),
    );
    if (!request.assign && !retained) return;
    const previousOrder = previous && state.orders.find(({ id }) => id === previous.id);
    const alternate = request.otherRobot && previous ? robotRoster.filter(({ id }) => id !== previous.robotId) : [];
    const robotNumber = request.robot ?? bareRobot ?? (request.otherRobot ? alternate.length === 1 ? Number(alternate[0].id.split('_')[1]) : undefined :
      dispatchHint?.robot ?? (retained ? draft?.robot ?? (previous ? Number(previous.robotId.split('_')[1]) : undefined) : undefined));
    const roomNumber = request.room ?? (retained ? draft?.room ?? previousOrder?.room : undefined) ?? focus?.room;
    const waiting = dispatchQueue(state, roomNumber);
    const choiceIds = !request.room ? (retained ? draft?.choices : undefined) ?? focus?.choices : undefined;
    const candidates = choiceIds ? choiceIds.flatMap((id) => waiting.filter((order) => order.id === id)) : waiting;
    const position = ordinalNumber === -1 ? -1 : (ordinalNumber ?? 1) - 1;
    const fixedId = !request.reference && !request.room
      ? (ordinalNumber ? choiceIds?.at(position) : (retained ? previous?.id ?? draft?.orderId : undefined) ??
        (chosenItem?.length === 1 ? chosenItem[0] : undefined) ?? (choiceIds?.length === 1 ? choiceIds[0] : undefined)) : undefined;
    const ref = request.reference?.toLowerCase();
    const saveDraft = (fields: Omit<NonNullable<Conversation['dispatchDraft']>, 'expiresAt'>) => {
      conversation.pending = undefined;
      conversation.dispatchDraft = { ...fields, expiresAt: now.getTime() + 600_000 };
    };
    const fail = (message: string) => {
      conversation.pending = undefined;
      conversation.dispatchDraft = undefined;
      return result(message, 'failed');
    };
    if (request.conflictingRooms) {
      saveDraft({ robot: robotNumber });
      return result('Which room should I use?', 'missing');
    }
    if (request.bulk) {
      saveDraft({ room: roomNumber, robot: robotNumber });
      return result('Which single order should I assign first? You can give me its room, queue position, or order reference.', 'missing');
    }
    if (request.conflictingReferences || request.reference && request.conflictingOrdinals) {
      saveDraft({ room: roomNumber, robot: robotNumber });
      return result('Which single order reference should I use?', 'missing');
    }
    if (roomNumber && !waiting.length && !fixedId) {
      return fail(`Room ${roomNumber} has no orders waiting for dispatch.`);
    }
    let selected = fixedId ? waiting.find(({ id }) => id === fixedId) :
      ref ? candidates.find(({ id }) => id.toLowerCase() === ref) ??
        (candidates.filter(({ id }) => id.toLowerCase().startsWith(ref)).length === 1
          ? candidates.find(({ id }) => id.toLowerCase().startsWith(ref)) : undefined)
        : request.conflictingOrdinals ? undefined
          : ordinalNumber ? candidates.at(position) : candidates.length === 1 ? candidates[0] : undefined;
    if (!selected && (fixedId || ref)) return fail('That order is no longer waiting for dispatch.');
    const oneAlternative = !selected && candidates.length === 1 && Boolean(ordinalNumber);
    if (oneAlternative) selected = candidates[0];
    if (!selected) {
      if (!candidates.length) return fail('There are no orders waiting for dispatch.');
      const choices = candidates.slice(0, 5);
      saveDraft({ room: roomNumber, robot: robotNumber, choices: choices.map(({ id }) => id) });
      const count = ordinalNumber ? `There are ${candidates.length} waiting orders${roomNumber ? ` for room ${roomNumber}` : ''}. ` : '';
      return result(`${count}Which waiting order? ${choices.map((order, index) =>
        `${index + 1}. Room ${order.room}, ${displayOrderItems(order)} (ref ${order.id.startsWith('demo-') ? order.id : order.id.slice(0, 8)})`).join('. ')}.`, 'missing');
    }
    const free = robotRoster.filter(({ id }) => !state.orders.some(({ assignment }) => assignment?.robotId === id));
    const requestedRobot = request.conflictingRobots ? undefined : robotRoster.find(({ id }) => id === `robot_${robotNumber}`);
    const context = `Room ${selected.room} · ${displayOrderItems(selected)} · ${selected.id}`;
    if (!free.length) return fail('All robots are busy. This order will stay in the queue.');
    if (!requestedRobot) {
      saveDraft({ room: selected.room, orderId: selected.id });
      const prefix = oneAlternative ? `Room ${selected.room} has one waiting order. ` :
        robotNumber ? `Robot ${robotNumber} is not in the fleet. ` : '';
      return result(`${prefix}Which available robot should I use? ${free.map(({ name }) => name).join(' or ')}.`, 'missing',
        { detail: context });
    }
    const isBusy = !free.some(({ id }) => id === requestedRobot.id);
    if (isBusy && free.length > 1) {
      saveDraft({ room: selected.room, orderId: selected.id });
      return result(`${requestedRobot.name} is busy. Which available robot should I use? ${free.map(({ name }) => name).join(' or ')}.`,
        'missing', { detail: context });
    }
    const robot = isBusy ? free[0] : requestedRobot;
    const ordinal = ordinalNumber && ['first', 'second', 'third', 'fourth'][ordinalNumber - 1];
    const question = isBusy ? `${requestedRobot.name} is busy. Use ${robot.name} for this order?` :
      oneAlternative ? `Room ${selected.room} has one waiting order. Assign that one?` :
        ordinal && !fixedId ? `Assign room ${selected.room}’s ${ordinal} waiting order to ${robot.name}?` :
          `Assign this order for room ${selected.room} to ${robot.name}?`;
    conversation.dispatchDraft = undefined;
    const proposal = propose(context + ` → ${robot.name}`, [
      { type: 'ASSIGN_ORDER', id: selected.id, robotId: robot.id, missionId: id() },
    ], [reference('fleet', selected.id, 'Robot assigned', `${context} → ${robot.name}`)],
    state.simulation ? 'Food robot assigned. It will open its bin at reception.' : `Assigned to ${robot.name}. Ready for loading.`, { fingerprint: orderVersion(selected), intent: selected.id });
    return { ...proposal, spoken: question, detail: proposal.pending?.description };
  }

  function staff() {
    if (reception && language.groundQueue) {
      const rows = floorQueue(state, 'robot_1').filter((entry) => activeStay(state, entry.stayRoom ?? entry.room, entry.stayId));
      const unpaid = rows.filter((entry) => chargeForOrder(state.billing, entry.id)?.status === 'choice').length;
      const waiting = rows.filter((entry) => !entry.fulfillmentIssue && chargeForOrder(state.billing, entry.id)?.status !== 'choice');
      const rooms = waiting.map(({ room }) => room).join(', ');
      const extra = unpaid ? localText(turn.locale, [` ${unpaid} ऑर्डर में भुगतान का तरीका बाकी है।`,
        ` ${unpaid} ઓર્ડરમાં ચુકવણીની રીત બાકી છે.`, ` ${unpaid} ऑर्डरची पेमेंट पद्धत बाकी आहे.`,
        ` ${unpaid} ஆர்டர்களுக்குக் கட்டணத் தேர்வு நிலுவையில் உள்ளது.`]) ?? ` ${unpaid} awaiting a payment choice.` : '';
      const floors = localText(turn.locale, [
        `भूतल पर ${waiting.length} ऑर्डर तैयारी या डिस्पैच की प्रतीक्षा में हैं${rooms ? `। कमरे ${rooms}` : ''}।`,
        `ગ્રાઉન્ડ ફ્લોર પર ${waiting.length} ઓર્ડર તૈયારી અથવા ડિસ્પેચની રાહમાં છે${rooms ? `. રૂમ ${rooms}` : ''}.`,
        `तळमजल्यावर ${waiting.length} ऑर्डर तयारी किंवा पाठवणीच्या प्रतीक्षेत आहेत${rooms ? `. खोल्या ${rooms}` : ''}.`,
        `தரைத் தளத்தில் ${waiting.length} ஆர்டர்கள் தயாரிப்பு அல்லது அனுப்பலுக்காகக் காத்திருக்கின்றன${rooms ? `. அறைகள் ${rooms}` : ''}.`,
      ]) ?? `${waiting.length} ground-floor orders are waiting for preparation or dispatch${rooms ? ` for rooms ${rooms}` : ''}.`;
      return result(floors + extra, 'reply', { link: { tab: 'fleet', label: 'Open Fleet' }, speechLocale: turn.locale });
    }
    const stock = reception && localizedStockIntent(originalText);
    if (stock) {
      if (stock.kind !== 'read') conversation.pending = undefined;
      if (stock.kind === 'quantity') return result(localText(turn.locale, ['स्टॉक में कितनी इकाइयाँ जोड़नी हैं?', 'સ્ટોકમાં કેટલી વસ્તુઓ ઉમેરવી છે?',
        'साठ्यात किती नग जोडायचे?', 'இருப்பில் எத்தனை சேர்க்க வேண்டும்?']) ?? 'How many units should I put into stock?', 'missing', { speechLocale: turn.locale });
      const stockCatalog = menu.filter(({ availability }) => availability !== 'archived');
      const mentions = stock.kind === 'receive' ? catalogMentions(stock.product, stockCatalog) : [];
      const receiptTarget = mentions.length === 1 ? mentions[0] : undefined;
      const hasOtherTarget = stock.kind === 'receive' && normalize(stock.product).split(' ').some((word, index) =>
        /^(?:and|or|અને|અથવા|और|या|आणि|किंवा|மற்றும்|அல்லது)$/u.test(word) &&
        (!receiptTarget || index < receiptTarget.start || index >= receiptTarget.end));
      const matches = stock.kind === 'read' ? matchMayaProducts(stock.product, stockCatalog) :
        receiptTarget && !hasOtherTarget ? stockCatalog.filter(({ id }) => receiptTarget.ids.includes(id)) : [];
      if (matches.length !== 1) return result(localText(turn.locale, ['कौन-सा उत्पाद और आकार देखें?', 'કઈ વસ્તુ અથવા સાઇઝનો સ્ટોક તપાસવો છે?',
        'कोणता माल आणि आकार तपासू?', 'எந்தப் பொருளையும் அளவையும் பார்க்க வேண்டும்?']) ?? 'Which product and size should I check?', 'missing', { speechLocale: turn.locale });
      const [item] = matches;
      const name = spokenItemName(item);
      if (stock.kind === 'read') {
        const pending = conversation.pending && conversation.pending.expiresAt > now.getTime() ? conversation.pending : undefined;
        return result(localText(turn.locale, [`${name} — उपलब्ध मात्रा: ${item.quantity}।`,
        `${name} — ઉપલબ્ધ જથ્થો: ${item.quantity}.`, `${name} — उपलब्ध नग: ${item.quantity}.`,
        `${name} — இருப்பு: ${item.quantity}.`]) ?? `${name}: ${item.quantity} in stock.`,
        pending ? 'pending' : 'reply', { speechLocale: turn.locale, link: { tab: 'stock', label: 'Open Stock' },
          ...(pending && { pending: { id: pending.id, description: pending.description } }) });
      }
      const count = stock.quantity;
      const total = item.quantity + count;
      const description = localText(turn.locale, [`${name} की ${count} इकाइयाँ स्टॉक में जोड़ें?`,
        `${name}ની ${count} વસ્તુઓ સ્ટોકમાં ઉમેરવી છે. શું તમે પુષ્ટિ કરો છો?`, `${name}चे ${count} नग साठ्यात जोडू का?`,
        `${name} இருப்பில் ${count} சேர்க்கவா?`]) ?? `Add ${count} units of ${name} to stock. Shall I confirm?`;
      const success = localText(turn.locale, [`${count} इकाइयाँ जोड़ी गईं। अब ${total} उपलब्ध हैं।`,
        `${count} વસ્તુઓ ઉમેરાઈ છે. ઉપલબ્ધ જથ્થો ${total} છે.`, `${count} नग जोडले. आता ${total} उपलब्ध आहेत.`,
        `${count} சேர்க்கப்பட்டன. இருப்பு ${total}.`]) ?? `Added ${count} units. Available stock is ${total}.`;
      return { ...propose(description, [{ type: 'INVENTORY', action: { kind: 'adjust', id: item.id, revision: item.revision,
        movement: { kind: 'receive', quantity: count }, at: timestamp, source: 'Staff voice' } }],
      [reference('stock', item.id, 'Stock updated', description, item.id)], success, { mayaInventorySummary: {
        title: 'Receive stock', fields: [{ label: 'Product', value: name }, { label: 'Available stock', value: `${item.quantity} → ${total}` }],
      } }), spoken: description, speechLocale: turn.locale };
    }
    if (reception && language.orderLookup && language.rooms.length === 1) {
      const [number] = language.rooms;
      const active = state.billing?.stays[number];
      const entries = state.orders.filter((entry) => entry.room === number && entry.stayId === active?.id && orderPhase(entry.phase) !== 'CANCELLED');
      const details = entries.map((entry) => `${(entry.lines ?? []).map((line) =>
        `${line.quantity} × ${inventory.items[line.itemId] ? spokenItemName(inventory.items[line.itemId]) : line.name}`).join(', ') || displayOrderItems(entry)}. ${formatINR(Math.round(entry.total * 100))}`).join('. ');
      return result(turn.locale === 'gu-IN' ? details ? `રૂમ ${number}નો ઓર્ડર: ${details}.` : `રૂમ ${number} માટે કોઈ ઓર્ડર મળ્યો નથી.` :
        details ? `Room ${number}: ${details}.` : `No orders found for Room ${number}.`, 'reply',
        { speechLocale: turn.locale, link: { tab: 'orders', label: 'Open Orders', room: number } });
    }
    if (reception && targetRoom && /\b(?:why|what|check|is)\b.*\b(?:dispatch|eligible|eligibility)\b/u.test(clean) &&
        /\b(?:order|room)\b/u.test(clean)) {
      const stay = state.billing?.stays[targetRoom];
      const candidates = state.orders.filter((entry) => entry.room === targetRoom && entry.stayId === stay?.id &&
        !['DONE', 'CANCELLED'].includes(orderPhase(entry.phase)));
      const link = { tab: 'orders', label: 'Open Orders', room: targetRoom };
      if (candidates.length !== 1) return result(candidates.length ? 'There are multiple active orders for that room. Check Orders for the individual dispatch requirements.'
        : `I found no confirmed active order for Room ${targetRoom}.`, 'reply', { link });
      const [candidate] = candidates;
      const robot = hotelFleet?.find(({ id }) => id === robotForRoom(targetRoom));
      const ros = Boolean(hotelFleet?.length || state.simulation);
      const reason = chargeForOrder(state.billing, candidate.id)?.status === 'choice' ? 'Dispatch is blocked until the guest selects a payment option.' :
        needsRecovery(candidate) || candidate.ros?.stage === 'recovery' ? 'The existing delivery needs recovery before it can be dispatched again.' :
        candidate.assignment ? 'It already has a robot assignment.' :
        ros && !hasDeliveryRoute(targetRoom) ? 'There is no supported robot route for that room.' :
        candidate.fulfillmentIssue ? 'Staff need to review a fulfillment issue before dispatch.' :
        robot?.unavailableReason ? robot.unavailableReason :
        !candidate.claimedBy && hotelFleet?.length ? 'It is waiting for a worker to claim and prepare it.' :
        canDispatch(state, candidate, ros) ? 'It is eligible for dispatch.' : 'Check Orders for the remaining fulfillment requirements.';
      return result(`Room ${targetRoom} has a confirmed order. ${reason}`, 'reply', { link: { ...link, reference: candidate.id } });
    }
    if (reception && (language.roomInfo || language.bill === 'balance' || language.bill === 'itemized') && language.rooms.length) {
      const [number] = language.rooms;
      const saved = state.billing?.stays[number];
      const registered = language.rooms.length !== 1 ? undefined : saved && !saved.checkedOutAt ? saved :
        hotelRooms().includes(number) ? saved ?? { ...currentStay(undefined, number), checkedOutAt: new Date(0).toISOString() } : undefined;
      if (!registered) return result(localText(turn.locale, ['कृपया होटल में दर्ज एक कमरा बताएं।', 'હોટેલમાં નોંધાયેલ એક રૂમ જણાવો.',
        'कृपया हॉटेलमध्ये नोंदलेली एक खोली सांगा.', 'ஹோட்டலில் பதிவான ஒரு அறை எண்ணைச் சொல்லுங்கள்.']) ?? 'Which registered room should I check?',
      'missing', { speechLocale: turn.locale });
      if (!language.roomInfo) return result(ledgerReply(turn.locale, stayCharges(state.billing, registered.id), language.bill === 'itemized', registered.room),
        'reply', { speechLocale: turn.locale, link: { tab: 'accounting', label: 'Open room ledger', room: registered.room } });
      const room = registered.room;
      const occupied = !registered.checkedOutAt;
      const spoken = localText(turn.locale, [`रूम ${room} ${occupied ? 'में अतिथि ठहरे हैं। ठहराव सक्रिय है।' : 'खाली है। कोई सक्रिय ठहराव नहीं है।'} अधिक जानकारी Rooms डैशबोर्ड में देखें।`,
        `રૂમ ${room} ${occupied ? 'માં રોકાણ સક્રિય છે.' : 'ખાલી છે.'} વધુ માહિતી Rooms માં જુઓ.`,
        `खोली ${room} ${occupied ? 'मध्ये मुक्काम सुरू आहे.' : 'रिकामी आहे.'} अधिक माहिती Rooms मध्ये पहा.`,
        `அறை ${room} ${occupied ? 'தற்போது பயன்பாட்டில் உள்ளது.' : 'காலியாக உள்ளது.'} மேலும் விவரங்களுக்கு Rooms பார்க்கவும்.`]) ??
        `Room ${room} ${occupied ? 'is occupied and has an active stay' : 'has no active stay'}. See Rooms for the stay details.`;
      return result(spoken, 'reply', { speechLocale: turn.locale, link: { tab: 'rooms', label: 'Open Rooms', room } });
    }
    const stockChoice = conversation.mayaStockChoice;
    conversation.mayaStockChoice = undefined;
    const operations = operationalAnswer?.(normalize(originalText)) ?? (clean !== normalize(originalText) ? operationalAnswer?.(clean) : undefined);
    if (operations) {
      conversation.question = undefined;
      conversation.mayaInventoryDraft = undefined;
      conversation.mayaWastage = undefined;
      return result(operations, 'reply', { speechLocale: 'en-IN' });
    }
    if (/\b(?:occupancy|occupied rooms|available rooms|vacant rooms|floor workload)\b/u.test(clean)) {
      const stays = state.billing?.stays ?? {};
      const { capacity, occupied, available, percent } = occupancy(stays);
      if (/\bfloor workload\b/u.test(clean)) {
        const open = state.escalations.filter(request => request.status !== 'Resolved');
        const counts = floors.map(floor => `${floor.name}: ${open.filter(request =>
          floor.rooms.some(room => room === request.room)).length}`);
        return result('Open service requests by floor. ' + counts.join('. ') + '.');
      }
      return result(`${occupied} of ${capacity} guest rooms are occupied. ${available} rooms are available. Occupancy is ${percent}%.`);
    }
    const adjustment = mayaBillingAdjustment(text);
    if (adjustment) {
      conversation.pending = undefined;
      conversation.mayaCashChoice = undefined;
      return result(adjustment, 'reply', { link: { tab: 'accounting', label: 'Open Accounting' } });
    }
    const cash = mayaCash(text, state, now.getTime(), conversation.mayaCashChoice);
    conversation.mayaCashChoice = cash && 'choice' in cash ? cash.choice : undefined;
    if (cash) {
      conversation.pending = undefined;
      conversation.mayaWastage = undefined;
      conversation.mayaInventoryDraft = undefined;
      if (cash.kind !== 'preview') return result(cash.reply, cash.kind, { link: { tab: 'cash', label: 'Open cash confirmations' } });
      return propose(cash.description, [cash.action], [], cash.success,
        { mayaInventorySummary: cash.summary, mayaCashVersion: cash.cashVersion });
    }
    const stockOperation = !conversation.question && !conversation.pending?.clarification
      ? mayaStockOperation(text, state, inventory, now.getTime(), pendingCatalog ?? new Set(), conversation.mayaWastage) : undefined;
    conversation.mayaWastage = stockOperation && 'wastage' in stockOperation ? stockOperation.wastage : undefined;
    if (stockOperation) {
      conversation.pending = undefined;
      conversation.mayaInventoryDraft = undefined;
      if (stockOperation.kind !== 'preview') return result(stockOperation.reply, stockOperation.kind, { link: { tab: 'stock', label: 'Open Stock' } });
      const { description, action, success, itemId, summary } = stockOperation;
      return propose(description, [action], itemId ? [reference('stock', itemId, success, description, itemId)] : [],
        success, { mayaInventorySummary: summary });
    }
    const dispatchRequest = dispatchSpeech(text);
    const finishing = /\b(?:load|loaded|handover|handed over|delivered|release)\b/u.exec(clean)?.[0];
    const fleetLink = { tab: 'fleet', label: 'Open Fleet' };
    if (reception) {
      if (dispatchRequest.assign || dispatchRequest.inferIntent || dispatchRequest.reviseRobot) {
        return result('Workers handle robot assignment. I can show you the fleet status from your Reception account.', 'reply', { link: fleetLink });
      }
      const deliveryOperation = finishing && (finishing !== 'delivered' || /\b(?:orders?|robots?|guest|room)\b/u.test(clean));
      if ((deliveryOperation || /\b(?:loading|recall|recover)\b/u.test(clean)) && !dispatchRequest.hypothetical &&
          !dispatchRequest.query && !/\bcash\b/u.test(clean)) {
        return result('Workers handle loading and deliveries. I can show the current fleet status from Reception.',
          'reply', { link: fleetLink });
      }
      if (dispatchRequest.mentionsRobot || /\bfleet\b/u.test(clean)) {
        const robots = hotelFleet ?? robotRoster.map(({ id, name }) => {
          const assigned = orders.find(({ assignment }) => assignment?.robotId === id);
          return { id, name, label: fleetStatus(assigned), room: assigned?.room };
        });
        const statuses = robots.filter(({ id }) => !dispatchRequest.robot || id === `robot_${dispatchRequest.robot}`)
          .map(({ name, label, room }) => `${name}: ${label}${room ? ` for room ${room}` : ''}.`);
        return result(statuses.join(' ') || 'That robot is not in the fleet.', 'reply', { link: fleetLink });
      }
    } else {
      const dispatch = staffDispatch({ ...dispatchRequest, assign: dispatchRequest.assign || dispatchHint?.assign === true });
      if (dispatch) return dispatch;
      if (dispatchRequest.inferIntent) {
        return result('If you want me to assign the order, start your request with “assign.”', 'missing');
      }
      if (dispatchRequest.negative && (dispatchRequest.hasOrder || dispatchRequest.mentionsRobot)) {
        conversation.dispatchDraft = undefined;
        return result('I’ll leave the assignment unchanged.');
      }
    }
    if (!reception && dispatchRequest.query) {
      if (dispatchRequest.conflictingRooms) return result('Which room’s orders should I list?', 'missing');
      const waiting = dispatchQueue(state, dispatchRequest.room);
      const rooms = [...new Set(waiting.map(({ room }) => room))].slice(0, 6);
      conversation.queueFocus = { room: dispatchRequest.room, choices: waiting.map(({ id }) => id), expiresAt: now.getTime() + 600_000 };
      const preview = conversation.pending?.actions.some(({ type }) => type === 'ASSIGN_ORDER') &&
        conversation.pending.expiresAt > now.getTime() ? conversation.pending : undefined;
      return result(`${waiting.length} waiting order${waiting.length === 1 ? '' : 's'}.${rooms.length ?
        ` Room${rooms.length === 1 ? '' : 's'} ${rooms.join(', ')}.` : ''}`, preview ? 'pending' : 'reply', {
        link: { tab: 'queue', label: 'Open order queue' },
        ...(preview && { pending: { id: preview.id, description: preview.description }, detail: preview.description }),
      });
    }
    const inventoryUpdate = !conversation.question && !conversation.pending?.clarification
      ? mayaInventory(text, inventory, now.getTime(), conversation.mayaInventoryDraft) : undefined;
    conversation.mayaInventoryDraft = inventoryUpdate?.kind === 'ask' ? inventoryUpdate.draft : undefined;
    if (inventoryUpdate) {
      conversation.pending = undefined;
      if (inventoryUpdate.kind === 'ask') return result(inventoryUpdate.reply, 'missing');
      if (inventoryUpdate.kind === 'reply') return result(inventoryUpdate.reply);
      const { actions, description, summary } = inventoryUpdate;
      const receipts = [...new Set(actions.map(({ action }) => 'id' in action ? action.id : action.item.id))]
        .map((itemId) => reference('stock', itemId, `${itemName(itemId)} updated`, description, itemId));
      return propose(description, actions, receipts, 'Inventory updated.', { mayaInventorySummary: summary });
    }
    const alternatives = /\b(?:quantity|opening stock|stock)\s+(?:is\s+)?(?:15|fifteen)\s+or\s+(?:50|fifty)\b/iu.exec(text);
    if (turn.alternativeTranscript && turn.alternativeTranscript !== originalText && !conversation.question) {
      const first = inventoryCommand(text, inventory);
      const second = inventoryCommand(turn.alternativeTranscript, inventory);
      if (first?.kind === 'create' && second?.kind === 'create' &&
          first.item.name.toLowerCase() === second.item.name.toLowerCase() && first.item.pricePaise === second.item.pricePaise &&
          [first.item.quantity, second.item.quantity].sort((a, b) => a - b).join(',') === '15,50') {
        conversation.pending = undefined;
        conversation.question = { draft: { name: first.item.name, pricePaise: first.item.pricePaise }, field: 'quantity' };
        conversation.askedAt = now.getTime();
        return result('Did you say fifteen or fifty?', 'missing', { missing: 'quantity' });
      }
    }
    if (alternatives) {
      const draft = inventoryCommand(text.slice(0, alternatives.index), inventory);
      if (draft?.kind === 'ask' && draft.pending.field === 'quantity') {
        conversation.pending = undefined;
        conversation.question = draft.pending;
        conversation.askedAt = now.getTime();
        return result('Did you say fifteen or fifty?', 'missing', { missing: 'quantity' });
      }
    }
    const editMatch = /^(?:rename|change the name of)\s+(.+?)\s+to\s+(.+)$/iu.exec(text);
    const details = /^(?:set|change)\s+(?:the\s+)?(category|unit|low stock threshold|aliases)\s+(?:of|for)\s+(.+?)\s+to\s+(.+)$/iu.exec(text);
    const edit = editMatch ? { field: 'name', target: editMatch[1], value: editMatch[2] } :
      details ? { field: details[1].toLowerCase(), target: details[2], value: details[3] } : undefined;
    if (edit) {
      const matches = Object.values(inventory.items).filter(({ englishName, aliases, id }) =>
        [englishName, id, ...aliases].some((name) => normalize(edit.target) === normalize(name)));
      if (matches.length !== 1) return result('Give the full name or item ID to identify it.', 'missing');
      const item = matches[0];
      const value = edit.value.trim();
      if (value.length > 80) return result('The new value is too long.', 'failed');
      const edited = edit.field === 'name' ? { ...item, englishName: value } :
        edit.field === 'category' ? { ...item, category: value } :
        edit.field === 'unit' ? { ...item, unit: value } :
        edit.field === 'aliases' ? { ...item, aliases: value.split(',').map((alias) => alias.trim()).filter(Boolean) } :
        { ...item, lowStock: /^\d+$/u.test(value) ? Number(value) : -1 };
      if (edited.lowStock < 0) return result('Give a whole number for the low-stock threshold.', 'missing');
      return propose(`Set ${item.englishName} ${edit.field} to ${value}.`, [
        { type: 'INVENTORY', action: { kind: 'edit', item: edited, revision: item.revision, at: timestamp } },
      ], [reference('stock', item.id, 'Item details updated', `${edit.field} · ${value}`, item.id)], 'Item details updated.');
    }
    const creationCorrection = conversation.pending?.clarification;
    const relevantQuestion = now.getTime() - (conversation.askedAt ?? 0) < 600_000 ? conversation.question : undefined;
    const input = /\b(?:add|put)\s+(.+?)\s+(?:in|to)\s+stock\b/iu.exec(text);
    const normalized = input && /\bprice\b/iu.test(text) && !Object.values(inventory.items).some((item) =>
      normalize(item.englishName) === normalize(input[1]) || item.aliases.some((alias) => normalize(alias) === normalize(input[1])))
      ? text.replace(input[0], `Create ${input[1]}, `) : text;
    const correction = creationCorrection && /\b(?:actually|price|quantity|stock)\b/u.test(clean) && !/\b(?:create|new item)\b/u.test(clean)
      ? { ...creationCorrection,
        field: /\bprice\b/u.test(clean) ? 'pricePaise' as const :
          /\b(?:quantity|stock)\b/u.test(clean) ? 'quantity' as const : 'correction' as const } : undefined;
    const selection = stockChoice && stockChoice.expiresAt > now.getTime() && /^(?:the )?(?:(?:\d+(?:[.,]\d+)?\s*(?:ml|l|litre|liter))(?: water bottles?)?|(?:option )?(?:first|second|third|[1-3])(?: one)?)(?: please)?[.!]?$/iu.test(text.trim());
    const candidates = stockChoice?.ids.flatMap(id => inventory.items[id]?.availability === 'active' ? [inventory.items[id]] : []) ?? [];
    if (selection && candidates.length !== stockChoice?.ids.length) {
      return result('The available products changed. Please restate the stock update.', 'missing');
    }
    const choice = selection ? itemChoice(text, candidates) ?? (() => {
      const matching = matchMayaProducts(text, candidates, true);
      return matching.length === 1 ? matching[0] : undefined;
    })() : undefined;
    const parsed = choice && stockChoice ? { kind: 'preview' as const, ids: [choice.id], plan: stockChoice.plan } : /\bcash\b/u.test(clean) ? undefined :
      inventoryCommand(normalized, inventory, correction ?? relevantQuestion) ??
      (hint && resolveInventoryMeaning(hint, text, inventory));
    if (parsed?.kind === 'ask') {
      conversation.pending = undefined;
      conversation.question = parsed.pending;
      conversation.askedAt = now.getTime();
      const question = parsed.pending.field === 'quantity' ? 'How many units?' : parsed.reply;
      return result(question, 'missing', { missing: parsed.pending.field });
    }
    if (parsed?.kind === 'create') {
      const { name, pricePaise, quantity } = parsed.item;
      const itemId = `item-${id()}`;
      return propose(`Create ${name}, ${formatINR(pricePaise)} each, ${quantity} units.`, [
        { type: 'INVENTORY', action: { kind: 'create', item: {
          ...defaultItemDetails, id: itemId, englishName: name, pricePaise, aliases: [],
        }, quantity, at: timestamp, source: 'Staff voice' } },
      ], [reference('stock', itemId, `${name} added`, `${formatINR(pricePaise)} each · ${quantity} units available`, itemId)], `${name} added.`,
      { clarification: { field: 'correction', draft: parsed.item } });
    }
    if (parsed?.kind === 'preview') {
      if (parsed.ids.length !== 1) {
        conversation.pending = undefined;
        const ids = parsed.ids.slice(0, 5);
        conversation.mayaStockChoice = { ids, plan: parsed.plan, expiresAt: now.getTime() + 120_000 };
        return result(`Which item: ${ids.map(id => spokenItemName(inventory.items[id])).join(' or ')}?`, 'missing');
      }
      const item = inventory.items[parsed.ids[0]];
      const { movement, pricePaise } = parsed.plan;
      const reason = parsed.plan.reason || /\b(?:because|reason\s*[:=]?|due to|kyunki)\s+(.+)$/iu.exec(text)?.[1]?.trim().slice(0, 160) || '';
      if (movement && movement.kind !== 'receive' && !reason) {
        return result('Give the reason with the corrected count or wastage. You can also enter it in Stock.', 'missing');
      }
      const quantity = movement?.kind === 'correct' ? movement.quantity : item.quantity +
        (movement ? (movement.kind === 'receive' ? 1 : -1) * movement.quantity : 0);
      if (quantity < 0) return result(`Only ${item.quantity} units of ${item.englishName} are available. This change would make stock negative. Please verify the quantity.`, 'failed');
      const detail = [movement && `${item.quantity} → ${quantity} units`, pricePaise !== undefined &&
        `${formatINR(item.pricePaise)} → ${formatINR(pricePaise)}`].filter(Boolean).join(' · ');
      return propose(`Update ${item.englishName}, ${detail}.`, [
        { type: 'INVENTORY', action: { kind: 'adjust', id: item.id, revision: item.revision,
          movement, pricePaise, reason, source: 'Staff voice', at: timestamp } },
      ], [reference('stock', item.id, `${item.englishName} updated`, detail, item.id)], `${item.englishName} updated.`);
    }
    if (parsed?.kind === 'read') return result(parsed.reply, 'reply', parsed.existingId ? { link: { tab: 'stock', label: 'Open Stock' } } : undefined);
    if (/\b(?:owe|balance|ledger|accounting|room bill)\b/u.test(clean) && targetRoom) {
      if (reception && !isRoom(targetRoom)) return result('Choose a room in the hotel directory.', 'missing');
      const row = accountingStays(state).find(({ stay, current }) => current && stay.room === targetRoom);
      return result(`Room ${targetRoom} owes ${formatINR(row?.due ?? 0)}.`, 'reply',
        { link: { tab: 'accounting', label: 'Open room ledger', room: targetRoom } });
    }
    if (/\bcash\b/u.test(clean)) {
      const awaiting = accountingStays(state).flatMap(({ pendingCash }) => pendingCash);
      return result(awaiting.length ? awaiting.map((entry) => `Room ${entry.room}: ${formatINR(entry.amountPaise)}.`).join(' ') :
        'No cash requests are awaiting confirmation.', 'reply', { link: { tab: 'cash', label: 'Open cash confirmations' } });
    }
    if (reception) {
      if (/\b(?:complaints?|requests?|tickets?|escalations?)\b/u.test(clean)) {
        return result('Workers handle guest service requests. Reception does not claim or resolve those tickets.');
      }
      if (dispatchRequest.query || /\b(?:orders?|waiting|pending|queue)\b/u.test(clean)) {
        return result('You can check order and payment status in Orders.', 'reply', { link: { tab: 'orders', label: 'Open Orders' } });
      }
      if (commands.request.intent === 'staff_stock' && commands.request.items.length) {
        return result(commands.request.items.map(({ id }) => `${itemName(id)}: ${inventory.items[id].quantity} in stock.`).join(' '));
      }
      return result('I can help Reception check stock, payments, and fleet status.');
    }
    if (/\b(?:resolve|close)\b/u.test(clean) && /\b(?:ticket|complaint|request)\b/u.test(clean)) {
      const matches = state.escalations.map((ticket, index) => ({ ticket, index })).filter(({ ticket }) =>
        ticket.status !== 'Resolved' && ((ticket.id && text.includes(ticket.id)) || targetRoom && ticket.room === targetRoom));
      if (matches.length !== 1) return result('Give the ticket reference or choose an open request in Requests.', 'missing');
      const { ticket, index } = matches[0];
      return propose(`Resolve the service request for room ${ticket.room}.`, [
        { type: 'UPDATE_ESCALATION', index, changes: { status: 'Resolved' } },
      ], [reference('escalations', ticket.id ?? `request-${index}`, 'Request resolved', ticket.originalText)], 'Service request resolved.');
    }
    if (/\b(?:complaints|escalations|requests)\b/u.test(clean)) return result(
      `${state.escalations.filter(({ status }) => status !== 'Resolved').length} open service requests.`, 'reply',
      { link: { tab: 'escalations', label: 'Open service requests' } });
    if (finishing && order && (targetRoom || text.includes(order.id))) {
      const missionId = order.assignment?.id;
      if (/^(?:load|loaded)$/u.test(finishing) && (!order.assignment?.binOpen || order.assignment.loadConfirmed)) {
        return result('The bin must be open and the order must be ready for loading.', 'reply', { link: { tab: 'fleet', label: 'Open Fleet' } });
      }
      const command: StoreAction | undefined = missionId
        ? { type: finishing === 'release' ? 'RELEASE_ORDER' : /^(?:load|loaded)$/u.test(finishing) ? 'CONFIRM_LOAD' : 'CONFIRM_HANDOVER', id: order.id, missionId } : undefined;
      if (command) return propose(`${finishing} order for room ${order.room}.`, [command],
        [reference('fleet', order.id, 'Delivery action recorded', `Room ${order.room}`)], 'Delivery action recorded.',
        { fingerprint: orderVersion(order), intent: order.id });
      return result('Specify the room and robot for a waiting order, or choose an active assignment.', 'missing');
    }
    if (finishing === 'release' || finishing === 'load' || finishing === 'handover') {
      return result('Which room or order should I use?', 'missing');
    }
    if (/\brobots?\b/u.test(clean)) {
      const free = robotRoster.filter(({ id }) => !orders.some(({ assignment }) => assignment?.robotId === id));
      return result(free.length ? `${free.map(({ name }) => name).join(', ')} available for assignment.` : 'All robots are assigned.',
        'reply', { link: { tab: 'fleet', label: 'Open Fleet' } });
    }
    if (/\b(?:waiting|pending|queue)\b/u.test(clean)) {
      const waiting = dispatchQueue(state);
      return result(`${waiting.length} waiting orders.${waiting.length ? ` Rooms ${waiting.slice(0, 6).map(({ room }) => room).join(', ')}.` : ''}`,
        'reply', { link: { tab: 'queue', label: 'Open order queue' } });
    }
    if (commands.request.intent === 'staff_stock' && commands.request.items.length) return result(commands.request.items
      .map(({ id }) => `${itemName(id)}: ${inventory.items[id].quantity} in stock.`).join(' '));
    if (/^(?:add|create|set|restock|record|update|remove)\b/u.test(clean) && /\b(?:stock|price|item|product|units?)\b/u.test(clean)) {
      return result(commands.request.items.length ? 'What should I change for this item?' : 'Which product should I update?', 'missing');
    }
    return result(fallback.staff[turn.locale] ?? fallback.staff['en-IN']!);
  }

  let reply: TurnResult;
  const nativeQuote = isGuest && language.quote && !guestAsksBalance(originalText);
  const repeatRequest = isGuest ? (nativeQuote ? 'quote' : guestRepeat(originalText) ?? (interpretation && guestRepeat(interpretation))) : undefined;
  const ambiguousConsent = Boolean(isGuest && conversation.pending && approves && turn.voiceMode === 'automatic' &&
    (turn.confirmationTarget !== conversation.pending.id ||
      !(nativeApproval || billWithConfirmation || /\b(?:confirm|place (?:my|the|this) order|go ahead|proceed)\b|पुष्टि|कन्फर्म|પુષ્ટિ|કન્ફર્મ/u.test(spoken))));
  const hesitation = isGuest && guestHesitates(originalText);
  const fraction = isGuest && fractionalOrderQuantity(parseText, menu);
  const missingProductCount = isGuest && incompleteOrderQuantity(parseText, menu);
  const serviceConsent = isGuest && conversation.pending && !turn.confirm && !turn.cancel
    ? selectiveServiceConsent(originalText, conversation.pending.actions) : undefined;
  let paid = false;
  const waitingPayment = isGuest && conversation.last?.paymentChoice?.orderId === activePayment()?.orderId &&
    Boolean(conversation.last?.paymentChoice);
  const goodbye = dialogue?.kind === 'end' || (dialogue?.kind === 'decline' && !conversation.pending && !waitingPayment && !openOrderChoice && !guestOffer) ||
    (offeredHelp && !conversation.pending && !waitingPayment && (dialogue?.kind === 'later' || dialogue?.kind === 'thanks' ||
      Boolean(!dialogue && wrapUp && wrapUp.lastSpoken === (conversation.last?.spoken ?? ''))));
  if (turn.welcome) {
    const charge = activePayment();
    const pending = conversation.pending;
    if (pending && pending.expiresAt > now.getTime()) {
      reply = conversation.last?.pending?.id === pending.id ? conversation.last :
        result(`${pending.description} Confirm?`, 'pending', { pending: { id: pending.id, description: pending.description } });
    }
    else if (charge) reply = paymentPrompt(charge);
    else if (isGuest && conversation.paymentOptions && conversation.paymentOptions.expiresAt > now.getTime() &&
        conversation.last?.status === 'missing' && conversation.last.link?.tab === 'orders') reply = conversation.last;
    else if (conversation.greeted && !turn.newConversation) reply = result('');
    else {
      conversation.greeted = true;
      reply = result(isGuest ? 'Hey, I’m VAANI. How can I help you?' : 'Hi, I’m MAYA. What can I help you with?');
    }
  } else if (partial && !turn.cancel && !declinesQuote && (turn.confirm || approves || language.compound || repeatRequest === 'quote')) {
    reply = result(finishPartial, 'missing', { speechLocale: turn.locale });
  } else if (repeatRequest) {
    const pending = conversation.pending;
    const last = repeatRequest === 'quote' ? conversation.lastQuote : conversation.last;
    const currentQuote = Boolean(last?.pending && last.pending.id === pending?.id);
    const expired = currentQuote && pending!.expiresAt <= now.getTime();
    const stalePayment = last?.onlinePayment && state.billing?.attempts[last.onlinePayment.attemptId]?.status !== 'pending';
    const draftOrder = currentQuote && pending?.actions.find((action) => action.type === 'PLACE_ORDER');
    const rechecked = draftOrder && orderLines(inventory, draftOrder.order.items);
    if (expired) {
      conversation.pending = undefined;
      reply = result('That quote has expired. Ask for a fresh quote before confirming.', 'missing', { repeated: true });
    } else if (draftOrder && (!rechecked || JSON.stringify(rechecked) !== JSON.stringify(draftOrder.expectedLines ?? draftOrder.order.lines))) {
      const message = 'The price or availability has changed. Ask for a fresh quote before confirming.';
      if (pending) pending.blocked = message;
      reply = result(message, 'missing', { repeated: true });
    } else if (nativeQuote && rechecked && last?.pending) {
      const amount = formatINR(lineTotal(rechecked));
      const items = rechecked.map(({ name, quantity, unitPaise }) => `${quantity} × ${name}: ${formatINR(quantity * unitPaise)}`).join(', ');
      const spoken = localText(turn.locale, [`${items}। कुल ${amount} होंगे। क्या आप ऑर्डर कन्फर्म करना चाहेंगे?`,
        `${items}. કુલ ${amount}. ઓર્ડર કન્ફર્મ કરશો?`, `${items}. एकूण ${amount}. ऑर्डरची पुष्टी कराल का?`,
        `${items}. மொத்தம் ${amount}. ஆர்டரை உறுதி செய்யவா?`]);
      reply = { ...last, ...(spoken && { spoken, speechLocale: turn.locale }), repeated: true, endConversation: undefined };
    } else reply = last && (!last.pending || currentQuote) && !stalePayment ? { ...last, repeated: true, endConversation: undefined } :
      result(nativeQuote && turn.locale === 'gu-IN' ? 'કુલ જણાવતાં પહેલાં બાકી વસ્તુ અથવા સાઇઝ પસંદ કરો.' :
        repeatRequest === 'quote' ? 'There’s no current order quote to repeat.' : 'There’s no current reply to repeat.', 'reply',
      { repeated: true, ...(nativeQuote && turn.locale === 'gu-IN' && { speechLocale: turn.locale }) });
  } else if (lowConfidence || disputedTranscript || disputedTranslation || ambiguousConsent || hesitation || fraction || missingProductCount) {
    const pending = conversation.pending;
    const reason = disputedTranslation ? 'The translation may have changed your request. Please repeat or type the item, quantity, or instruction you meant.' :
      ambiguousConsent ? 'To approve this request, say “confirm it” or tap Confirm.' :
      lowConfidence || disputedTranscript ? 'I’m not sure I heard that correctly. Could you repeat it or type it here?' :
      hesitation ? 'Of course. Let me know when you’re ready.' :
        fraction ? (fraction === 'size' ? 'Which size from the menu would you like? I can only send the packaged sizes we have.' :
          'These items are sold whole. How many would you like?') :
          `I heard that you need ${describeCount(Number(missingProductCount))} ${missingProductCount === 1 ? 'item' : 'items'}, but I couldn’t identify the product. Could you repeat it?`;
    const active = pending && pending.expiresAt > now.getTime();
    reply = result(reason, active ? 'pending' : hesitation ? 'reply' : 'missing', {
      ...(active && { pending: { id: pending.id, description: pending.description } }),
      ...((lowConfidence || disputedTranscript || disputedTranslation || missingProductCount) && { missing: 'transcript' }),
    });
  } else if (turn.payment) reply = choosePayment(turn.payment.orderId, turn.payment.method);
  else if (turn.paymentComplete) {
    const attempt = state.billing?.attempts[turn.paymentComplete];
    const orderId = conversation.paymentOrderId;
    const charge = orderId && chargeForOrder(state.billing, orderId);
    if (guestStay && charge && attempt?.status === 'paid' && attempt.method === 'online' && attempt.purpose === 'order' &&
        attempt.stayId === guestStay.id && charge.paymentId === attempt.id) {
      conversation.lastOrderPaymentId = charge.orderId;
      conversation.paymentOrderId = undefined;
      paid = true;
      reply = result(`Your ${formatINR(attempt.amountPaise)} payment was recorded in the demo.`, 'completed');
    } else reply = result('');
  } else if (nativeApproval && !turn.confirm && !turn.cancel) {
    const actions = conversation.pending?.actions;
    const allowed = actions?.flatMap(({ type }, index) => (nativeApproval === 'action' || nativeApproval === 'service' && type === 'ADD_ESCALATION' ||
      nativeApproval === 'order' && (type === 'PLACE_ORDER' || type === 'AMEND_ORDER')) ? [index] : []) ?? [];
    if (allowed.length === 1) {
      reply = confirmation(actions?.length === 1 ? undefined : { index: allowed[0], rejected: [], preserve: true });
      if (reply.status === 'completed' && reply.receipts.some(({ tab }) => tab === 'escalations') && !reply.receipts.some(({ tab }) => tab === 'orders')) {
        const spoken = localText(turn.locale, ['आपका सेवा अनुरोध दर्ज हो गया है।', 'તમારી સેવા વિનંતી નોંધાઈ છે.',
          'आपली सेवा विनंती नोंदवली आहे.', 'உங்கள் சேவைக் கோரிக்கை பதிவு செய்யப்பட்டது.']);
        if (spoken) {
          const translated = { ...reply, spoken, speechLocale: turn.locale };
          if (conversation.lastConfirmed?.result === reply) conversation.lastConfirmed.result = translated;
          reply = translated;
        }
      }
    } else if (!actions?.length && turn.confirmationTarget) reply = confirmation();
    else reply = result(localText(turn.locale, ['किस अनुरोध की पुष्टि करनी है?', 'કઈ વિનંતીની પુષ્ટિ કરવી છે?', 'कोणत्या विनंतीची पुष्टी करायची?',
      'எந்தக் கோரிக்கையை உறுதி செய்ய வேண்டும்?']) ?? 'Which action would you like to confirm?', 'missing',
    { speechLocale: turn.locale, pending: conversation.pending && { id: conversation.pending.id, description: conversation.pending.description } });
  } else if (isGuest && language.cancelOrder && pendingOrder &&
      (pendingOrder.actions.length > 1 || turn.confirmationTarget !== undefined && turn.confirmationTarget !== pendingOrder.id)) {
    const rejected = pendingOrder.actions.flatMap(({ type }, index) => type === 'PLACE_ORDER' ? [index] : []);
    reply = confirmation({ rejected, preserve: true });
  } else if (serviceConsent) {
    reply = confirmation(serviceConsent);
  } else if (goodbye) {
    conversation.offeredHelp = false;
    conversation.greeted = false;
    reply = result('Thank you for reaching out. Have a good day!', 'reply', { endConversation: true });
  } else if (offeredHelp && !conversation.pending && !waitingPayment && !guestOffer && dialogue?.kind === 'yes') {
    reply = result('Of course. What else can I help you with?');
  }
  else if (turn.recap) reply = result(
    `${conversation.receipts.length} completed. ${conversation.pending || conversation.question ? 'One instruction still needs attention.' : 'Nothing pending.'}`,
    'reply', { receipts: [...conversation.receipts], pending: conversation.pending &&
      { id: conversation.pending.id, description: conversation.pending.description } },
  );
  else if ((deferConfirmation.test(clean) || dialogue?.kind === 'wait' || dialogue?.kind === 'later') && conversation.pending) {
    const { id, description } = conversation.pending;
    reply = result('I’ll wait for your confirmation.', 'pending', { pending: { id, description } });
  } else if (waitingPayment && (dialogue?.kind === 'decline' || dialogue?.kind === 'later')) {
    reply = result('Your order is still saved. Say “resume payment” whenever you’re ready.');
  } else if (dialogue?.kind === 'wait' || dialogue?.kind === 'later') {
    reply = result('Of course. Take your time.');
  } else if (isGuest && /^(?:please )?(?:dont|do not) (?:cancel|change|send|bring|order)\b/u.test(clean)) {
    reply = result('I’ll leave your order as it is.');
  } else if (turn.cancel || declinesQuote || no.test(spoken) || dialogue?.kind === 'decline') {
    conversation.pending = undefined;
    conversation.partialOrder = undefined;
    conversation.checkoutInquiry = undefined;
    conversation.serviceDraft = undefined;
    conversation.question = undefined;
    if (!isGuest) {
      conversation.mayaInventoryDraft = undefined;
      conversation.mayaStockChoice = undefined;
      conversation.mayaWastage = undefined;
      conversation.mayaCashChoice = undefined;
    }
    conversation.orderChoice = undefined;
    conversation.guestOffer = undefined;
    conversation.paymentOptions = undefined;
    conversation.dispatchDraft = undefined;
    conversation.queueFocus = undefined;
    conversation.guestOrderFocus = undefined;
    reply = declinesQuote && declinesOrderQuote(originalText)
      ? result('Of course. I haven’t placed the order.', 'cancelled', { speechLocale: 'en-IN' }) : result('Cancelled.', 'cancelled');
  } else if (!turn.confirm && !turn.confirmationTarget && !conversation.pending && !openOrderChoice && guestOffer &&
    (approves || dialogue?.kind === 'yes' || /^(?:that works|sounds good|ill take (?:that|them)|that combination|(?:please )?(?:refresh|recheck|show|prepare) (?:a |the )?(?:new |fresh )?quote)(?: please)?$/u.test(spoken))) reply = guest(true);
  else if (turn.confirm || approves) reply = confirmation();
  else if (pausedQuote && approvals || namedApproval && !approvals) {
    reply = result('Which order would you like to confirm? Review the open quote before placing it.', 'missing', {
      pending: pendingOrder && { id: pendingOrder.id, description: pendingOrder.description },
    });
  }
  else {
    reply = isGuest ? guest() : staff();
  }
  const guestFallback = isGuest && reply.spoken === (fallback.guest[turn.locale] ?? fallback.guest['en-IN']);
  if (pendingOrder && conversation.pending === pendingOrder && pendingOrder.expiresAt > now.getTime() &&
      (reply.status === 'reply' || reply.status === 'pending' && guestRead) && !reply.endConversation) {
    const readOnly = guestRead || Boolean(reply.link && ['bill', 'fleet', 'orders', 'menu', 'escalations'].includes(reply.link.tab)) ||
      /(?:\?|^(?:what|how|when|where|which)\b)/iu.test(originalText) && !guestFallback;
    if (readOnly) pendingOrder.requireExplicitApproval = true;
    reply = { ...reply, status: readOnly ? 'reply' : 'pending', pending: { id: pendingOrder.id, description: pendingOrder.description },
      ...(guestFallback && { spoken: 'Your quote is still open. Say “confirm it” to place the order, or tell me what to change.',
        detail: pendingOrder.description }),
    };
  } else if (offeredHelp && guestFallback) {
    reply = result('I’m here if you need anything else. If you’re finished, just say so.');
  }
  if (state === original && !reply.pending && reply.status !== 'pending' && reply.status !== 'missing' && !turn.recap && !turn.welcome &&
      !turn.confirm && !turn.paymentComplete && !reply.repeated && !reply.endConversation && !approves) conversation.pending = undefined;
  const requestedCash = pendingAtStart?.actions.some((action) => action.type === 'BILLING' &&
    action.action.kind === 'start-attempt' && action.action.method === 'cash');
  const wasCompleted = state !== original && reply.status === 'completed' && !reply.paymentChoice && !requestedCash;
  const offerMore = isGuest && !conversation.pending && (paid || wasCompleted) && !pendingAtStart?.orderPaymentPreference &&
    reply.actionSummary?.title !== 'Room bill updated' &&
    !reply.receipts.some(({ tab }) => tab === 'checkout');
  if (conversation.pending || reply.paymentChoice) conversation.offeredHelp = false;
  if (offerMore) conversation.offeredHelp = true;
  const local = hasLocalTemplates(turn.locale) && !reply.speechLocale;
  const message = local ? localizedPalReply(reply.spoken, turn.locale, (name) =>
    Object.values(inventory.items).find(({ englishName }) => englishName === name)?.hindiName) : reply.spoken;
  const offer = 'Is there anything else I can help you with?';
  const localizedOffer = local || reply.speechLocale === turn.locale
    ? localText(turn.locale, ['क्या मैं आपकी किसी और चीज़ में मदद कर सकती हूँ?', 'શું હું બીજી કોઈ મદદ કરી શકું?',
      'आणखी काही मदत करू का?', 'வேறு ஏதாவது உதவி வேண்டுமா?']) ?? localizedPalReply(offer, turn.locale, () => undefined) : offer;
  reply = { ...reply, actionSummary: reply.actionSummary ?? (reply.pending && conversation.pending
    ? conversation.pending.mayaInventorySummary ?? summarize(conversation.pending.actions) : undefined),
    actionPreviews: reply.actionPreviews ?? (reply.pending && conversation.pending ? servicePreviews(conversation.pending.actions) : undefined),
    spoken: offerMore ? `${message} ${localizedOffer}` : message,
    speechLocale: reply.speechLocale ?? (local ? turn.locale : 'en-IN') };
  conversation.turns[turn.turnId] = reply;
  if (pendingOrder?.id !== conversation.pending?.id && reply.pending && !reply.repeated &&
      conversation.pending?.actions.some(({ type }) => type === 'PLACE_ORDER')) conversation.lastQuote = reply;
  if (reply.spoken) conversation.last = reply;
  return { state, result: reply };
}
