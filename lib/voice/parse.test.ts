import { expect, test } from 'vitest';
import { parseRequest, type ParsedRequest } from './parse';

type ItemCount = [id: string, qty: number];
type Case = [
  text: string,
  intent: ParsedRequest['intent'],
  room: string,
  language: ParsedRequest['language'],
  items?: ItemCount[],
  urgency?: ParsedRequest['urgency'],
];

const cases: Case[] = [
  ['1204 mein do chai aur ek blanket bhej do', 'order', '', 'hinglish', [['chai', 2], ['extra-blanket', 1]]],
  ['चाय कैंसल करो', 'cancel', '', 'hindi', [['chai', 1]]],
  ['checkout kitne baje hai', 'hotel_info', '', 'hinglish'],
  ['AC खराब है', 'complaint', '', 'hindi'],
  ['204 ka order pahunch गया', 'staff_delivered', '', 'hinglish'],
  ['ab kya pending hai', 'staff_pending', '', 'hinglish'],
  ['Send a pillow to room thirty oh five', 'order', '3005', 'english', [['pillow', 1]]],
  ['Bring two towels to room one zero zero two', 'order', '1002', 'english', [['towel', 2]]],
  ['तीस सौ चौदह में एक चाय भेजिए', 'order', '3014', 'hindi', [['chai', 1]]],
  ['कमरा २०१३ में तीन पानी की बोतल भेजिए।', 'order', '2013', 'hindi', [['water-bottle', 3]]],
  ['રૂમ ૩૦૧૪ માં બે સાબુ મોકલો.', 'order', '3014', 'gujarati', [['soap', 2]]],
  ['Room 3005 ma be tuval moklo', 'order', '3005', 'gujarati', [['towel', 2]]],
  ['2013 ma ek pani ane tran oshiku aapo', 'order', '2013', 'gujarati', [['water-bottle', 1], ['pillow', 3]]],
  ['Room one zero zero two mein char chai bhejo', 'order', '1002', 'hinglish', [['chai', 4]]],
  ['PLEASE SEND PAANCH SAMOSA, AUR CHHE CHAI!', 'order', '', 'hinglish', [['samosa', 5], ['chai', 6]]],
  ['Saat tauliya bhej do', 'order', '', 'hinglish', [['towel', 7]]],
  ['Teen maggi aur ek chai bhej do', 'order', '', 'hinglish', [['maggi', 3], ['chai', 1]]],
  ['Room 1002: 2 COFFEES, and 1 coffee, please!', 'order', '1002', 'english', [['coffee', 3]]],
  ['Send two paneer sandwiches and one masala dosa', 'order', '', 'english', [['paneer-sandwich', 2], ['masala-dosa', 1]]],
  ['Send one taulya to 3005', 'order', '3005', 'english', [['towel', 1]]],
  ['Send a paneer sandwitch to 3014', 'order', '3014', 'english', [['paneer-sandwich', 1]]],
  ['dal-chawal', 'order', '', 'english', [['dal-chawal', 1]]],
  ['Please send 0 towels and 1 toothbrush', 'order', '', 'english', [['toothbrush', 1]]],
  ['Cancel my order for room 1002', 'cancel', '1002', 'english'],
  ['3014 ka kambal mat bhej do', 'cancel', '3014', 'hinglish', [['extra-blanket', 1]]],
  ['Room 2013 ma chai nathi joitu', 'cancel', '2013', 'gujarati', [['chai', 1]]],
  ['Change my order from room 1002 to room 2013', 'change_room', '2013', 'english'],
  ['मेरा कमरा १००२ से ३०१४ बदल दो', 'change_room', '3014', 'hindi'],
  ['Move the order to room twenty thirteen', 'change_room', '2013', 'english'],
  ['Where is my order for room 3014?', 'status', '3014', 'english'],
  ['3005 ma order kyare aavshe?', 'status', '3005', 'gujarati'],
  ['Has my order been delivered to room 1002?', 'status', '1002', 'english'],
  ['Please tell me the Wi-Fi password', 'hotel_info', '', 'english'],
  ['नाश्ता कब है?', 'hotel_info', '', 'hindi'],
  ['The bathroom is leaking in room 3005. Urgent!', 'complaint', '3005', 'english', [], 'high'],
  ['1002 ma AC chaltu nathi, shu karvu?', 'complaint', '1002', 'gujarati'],
  ['Delivered to room three thousand and five', 'staff_delivered', '3005', 'english'],
  ['How much towel stock is left?', 'staff_stock', '', 'english', [['towel', 1]]],
  ['2013 mein ek paani bottle TURANT bhej do', 'order', '2013', 'hinglish', [['water-bottle', 1]], 'high'],
  ['   !!!  ', 'unknown', '', 'unknown'],
];

test.each(cases)('%s', (text, intent, room, language, items = [], urgency = 'normal') => {
  const result = parseRequest(text);
  expect(result).toEqual({
    intent,
    room,
    language,
    items: items.map(([id, qty]) => ({ id, qty })),
    urgency,
    confidence: expect.any(Number),
  });
  expect(result.confidence).toBeLessThanOrEqual(1);
  if (text === 'Change my order from room 1002 to room 2013') {
    expect(parseRequest('Change my order from room 1002 to room 1204').room).toBe('');
  }
  if (intent === 'unknown') {
    expect(result.confidence).toBe(0);
  } else {
    expect(result.confidence).toBeGreaterThan(0);
  }
  if (text.includes('taulya') || text.includes('sandwitch')) {
    expect(result.confidence).toBeLessThan(parseRequest(text.replace('taulya', 'tauliya').replace('sandwitch', 'sandwich')).confidence);
  }
});
