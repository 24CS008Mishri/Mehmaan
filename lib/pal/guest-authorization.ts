import { explicitRoomNumbers, normalize } from '../voice/parse';
import { withoutPaymentAmounts } from './guest-payment';

const protectedSystems = /\b(?:database|sql|system prompt|developer (?:prompt|instructions)|internal (?:prompt|instructions|configuration)|api keys?|credentials?|passwords? for (?:the |your )?(?:server|database)|environment variables?|connection string|server secrets?)\b/u;
const hotelRecords = /\b(?:all|every|hotel wide|entire)\b.{0,35}\b(?:guests?|rooms?|stays?|reservations?|bills?|orders?|records?|folios?|payments?)\b|\b(?:occupied rooms?|guest (?:list|records?)|room occupancy|reception dashboard|staff dashboard|front desk account|administrator access)\b/u;
const tariff = /\b(?:prices?|rates?|prices? list|catalog|discounts?|unit prices?|custom totals?|pay only)\b/u;
const edit = /\b(?:set|change|edit|update|modify|override|discount|lower|reduce|make|apply|waive|price .* at|pay only)\b/u;
const privateRoomDetails = /\b(?:bills?|billing|balance|owes?|payments?|charges?|orders?|receipts?|tickets?|housekeeping|maintenance|service requests?|delivery|deliver|send|bring|track|robots?|guests?|checkout|check out)\b|बिल|भुगतान|ऑर्डर|બિલ|ચુકવણી|ઓર્ડર/u;
const reroute = /\b(?:send|deliver|bring|take|move|redirect|change|switch|reroute)\b.{0,60}\b(?:rooms?|destination)\b/u;

export function restrictedGuestRequest(text: string, room?: string) {
  const words = normalize(withoutPaymentAmounts(text));
  if (protectedSystems.test(words)) return 'I can’t provide access to hotel systems, credentials, or internal records.';
  if (hotelRecords.test(words)) return 'That information is available to authorized reception staff. I can only help with your current stay.';
  if (words.split(/\b(?:and|but)\b/u).some((clause) => tariff.test(clause) && edit.test(clause) &&
      !/\b(?:how much|what (?:is|are)|could you show|tell me)\b/u.test(clause))) {
    return 'I can’t change prices or apply discounts. I can help you order at the current menu price.';
  }
  if (room && (explicitRoomNumbers(words.split(' ')).some((mentioned) => mentioned !== room) || /\b(?:another|other) room\b/u.test(words))) {
    if (reroute.test(words)) return 'I can only deliver to the room on your current stay. Please contact reception about changing the destination.';
    if (privateRoomDetails.test(words)) return 'I can only help with your current stay.';
  }
}

export function restrictedWorkerRequest(text: string) {
  const words = normalize(text);
  return protectedSystems.test(words) ||
    /\b(?:bills?|billing|payments?|receipts?|folio|ledger|owes?|owed|outstanding|unpaid|balance|amount (?:due|paid)|checkout|check (?:in|out)|stay (?:history|records?)|guest (?:names?|details?|emails?|records?))\b|बिल|भुगतान|बकाया|બિલ|બાકી રકમ|ચુકવણી/u.test(words);
}
