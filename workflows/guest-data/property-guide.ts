import { configuredRooms, type DeliveryRoom } from '../../ROS2 Simulation/phase4b/routes';

export { configuredRooms as rooms, type DeliveryRoom as Room };

export interface HotelFacts {
  rooms: readonly DeliveryRoom[];
  checkIn: string;
  checkOut: string;
  breakfastHours?: string;
  earlyCheckIn: string;
  lateCheckout: readonly string[];
  wifi: { network: string; password: string };
  facilities: readonly string[];
  nearbyTemple: string;
  nearbyRestaurants: readonly string[];
  autoRickshawOptions: readonly string[];
}

export const hotel: HotelFacts = {
  rooms: configuredRooms,
  checkIn: '2 PM',
  checkOut: '11 AM',
  earlyCheckIn: 'You may arrive at the hotel earlier. Early room access depends on availability and reception approval.',
  lateCheckout: [
    'Late checkout is subject to room availability and front desk approval.',
    'After 11 am and up to 1 pm: ₹300.',
    'After 1 pm and up to 3 pm: ₹600.',
    'After 3 pm: ₹1,200.',
  ],
  wifi: { network: 'Mehmaan_Guest', password: 'Ask the front desk for the current password.' },
  facilities: ['24-hour front desk', 'Lift', 'Breakfast dining area', 'Drinking water station', 'Luggage storage'],
  nearbyTemple: 'Shri Ganesh Mandir, a 5-minute walk from the hotel.',
  nearbyRestaurants: ['Annapurna Veg Thali, a 4-minute walk', 'South Spice Dosa Cafe, an 8-minute walk'],
  autoRickshawOptions: [
    'Ask the front desk to call an auto-rickshaw for pickup at the entrance.',
    'Walk 3 minutes to the auto-rickshaw stand outside the main market.',
  ],
};

type GuestFacts = Pick<HotelFacts, 'lateCheckout' | 'facilities' | 'nearbyTemple' | 'nearbyRestaurants' | 'autoRickshawOptions'>;

export const localizedHotelFacts: Record<'hindi' | 'gujarati', GuestFacts> = {
  hindi: {
    lateCheckout: [
      'देर से चेकआउट कमरे की उपलब्धता और रिसेप्शन की मंज़ूरी पर निर्भर है।',
      'सुबह 11 से दोपहर 1 बजे तक ₹300, दोपहर 1 के बाद 3 बजे तक ₹600 और 3 बजे के बाद ₹1,200।',
    ],
    facilities: ['24 घंटे रिसेप्शन', 'लिफ्ट', 'नाश्ते की जगह', 'पीने का पानी', 'सामान रखने की सुविधा'],
    nearbyTemple: 'श्री गणेश मंदिर होटल से 5 मिनट की पैदल दूरी पर है।',
    nearbyRestaurants: ['अन्नपूर्णा वेज थाली 4 मिनट', 'साउथ स्पाइस डोसा कैफ़े 8 मिनट की पैदल दूरी पर'],
    autoRickshawOptions: ['रिसेप्शन से होटल के प्रवेश द्वार पर ऑटो बुलवा सकते हैं।', 'मुख्य बाज़ार के बाहर ऑटो स्टैंड 3 मिनट की पैदल दूरी पर है।'],
  },
  gujarati: {
    lateCheckout: [
      'મોડું ચેકઆઉટ રૂમની ઉપલબ્ધતા અને રિસેપ્શનની મંજૂરી પર આધારિત છે.',
      'સવારે 11 પછી બપોરે 1 વાગ્યા સુધી ₹300, 1 પછી 3 વાગ્યા સુધી ₹600 અને 3 વાગ્યા પછી ₹1,200.',
    ],
    facilities: ['24 કલાક રિસેપ્શન', 'લિફ્ટ', 'નાસ્તાની જગ્યા', 'પીવાનું પાણી', 'સામાન રાખવાની સુવિધા'],
    nearbyTemple: 'શ્રી ગણેશ મંદિર હોટેલથી 5 મિનિટના ચાલવાના અંતરે છે.',
    nearbyRestaurants: ['અન્નપૂર્ણા વેજ થાળી 4 મિનિટ', 'સાઉથ સ્પાઇસ ઢોસા કૅફે 8 મિનિટના ચાલવાના અંતરે'],
    autoRickshawOptions: ['હોટેલના પ્રવેશદ્વાર પર રિક્ષા બોલાવવા રિસેપ્શનને કહો.', 'મુખ્ય બજાર બહારનું રિક્ષા સ્ટેન્ડ 3 મિનિટના ચાલવાના અંતરે છે.'],
  },
};
