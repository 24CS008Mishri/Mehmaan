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
  ['204 ka order pahunch गया', 'staff_delivered', '204', 'hinglish'],
  ['209 ka order pahunch गया', 'staff_delivered', '', 'hinglish'],
  ['ab kya pending hai', 'staff_pending', '', 'hinglish'],
  ['Send a pillow to room three oh five', 'order', '305', 'english', [['pillow', 1]]],
  ['Bring two towels to room one zero two', 'order', '102', 'english', [['towel', 2]]],
  ['तीन सौ चार में एक चाय भेजिए', 'order', '304', 'hindi', [['chai', 1]]],
  ['कमरा २०३ में तीन पानी की बोतल भेजिए।', 'order', '203', 'hindi', [['water-bottle', 3]]],
  ['રૂમ ૩૦૪ માં બે સાબુ મોકલો.', 'order', '304', 'gujarati', [['soap', 2]]],
  ['Room 305 ma be tuval moklo', 'order', '305', 'gujarati', [['towel', 2]]],
  ['203 ma ek pani ane tran oshiku aapo', 'order', '203', 'gujarati', [['water-bottle', 1], ['pillow', 3]]],
  ['Room one zero two mein char chai bhejo', 'order', '102', 'hinglish', [['chai', 4]]],
  ['PLEASE SEND PAANCH SAMOSA, AUR CHHE CHAI!', 'order', '', 'hinglish', [['samosa', 5], ['chai', 6]]],
  ['Saat tauliya bhej do', 'order', '', 'hinglish', [['towel', 7]]],
  ['Teen maggi aur ek chai bhej do', 'order', '', 'hinglish', [['maggi', 3], ['chai', 1]]],
  ['Room 102: 2 COFFEES, and 1 coffee, please!', 'order', '102', 'english', [['coffee', 3]]],
  ['Send two paneer sandwiches and one masala dosa', 'order', '', 'english', [['paneer-sandwich', 2], ['masala-dosa', 1]]],
  ['Send one taulya to 305', 'order', '305', 'english', [['towel', 1]]],
  ['Send a paneer sandwitch to 304', 'order', '304', 'english', [['paneer-sandwich', 1]]],
  ['dal-chawal', 'order', '', 'english', [['dal-chawal', 1]]],
  ['Please send 0 towels and 1 toothbrush', 'order', '', 'english', [['toothbrush', 1]]],
  ['Cancel my order for room 102', 'cancel', '102', 'english'],
  ['304 ka kambal mat bhej do', 'cancel', '304', 'hinglish', [['extra-blanket', 1]]],
  ['Room 203 ma chai nathi joitu', 'cancel', '203', 'gujarati', [['chai', 1]]],
  ['Change my order from room 102 to room 203', 'change_room', '203', 'english'],
  ['मेरा कमरा १०२ से ३०४ बदल दो', 'change_room', '304', 'hindi'],
  ['Move the order to room two oh three', 'change_room', '203', 'english'],
  ['Where is my order for room 304?', 'status', '304', 'english'],
  ['305 ma order kyare aavshe?', 'status', '305', 'gujarati'],
  ['Has my order been delivered to room 102?', 'status', '102', 'english'],
  ['Please tell me the Wi-Fi password', 'hotel_info', '', 'english'],
  ['नाश्ता कब है?', 'hotel_info', '', 'hindi'],
  ['The bathroom is leaking in room 305. Urgent!', 'complaint', '305', 'english', [], 'high'],
  ['102 ma AC chaltu nathi, shu karvu?', 'complaint', '102', 'gujarati'],
  ['Delivered to room three hundred and five', 'staff_delivered', '305', 'english'],
  ['How much towel stock is left?', 'staff_stock', '', 'english', [['towel', 1]]],
  ['203 mein ek paani bottle TURANT bhej do', 'order', '203', 'hinglish', [['water-bottle', 1]], 'high'],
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
  if (text === 'Change my order from room 102 to room 203') {
    expect(parseRequest('Change my order from room 102 to room 1204').room).toBe('');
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
