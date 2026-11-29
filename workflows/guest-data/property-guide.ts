export const rooms = ['1002', '2013', '3014', '3005'] as const;
export type Room = (typeof rooms)[number];

export interface HotelFacts {
  rooms: readonly Room[];
  checkIn: string;
  checkOut: string;
  lateCheckout: readonly string[];
  wifi: { network: string; password: string };
  facilities: readonly string[];
  nearbyTemple: string;
  nearbyRestaurants: readonly string[];
  autoRickshawOptions: readonly string[];
}

export const hotel: HotelFacts = {
  rooms,
  checkIn: '12 pm',
  checkOut: '11 am',
  lateCheckout: [
    'Late checkout is subject to room availability and front desk approval.',
    'After 11 am and up to 1 pm: ₹300.',
    'After 1 pm and up to 3 pm: ₹600.',
    'After 3 pm: ₹1,200.',
  ],
  wifi: { network: 'Mehmaan Guest', password: 'Ask the front desk for the current password.' },
  facilities: ['24-hour front desk', 'Lift', 'Breakfast dining area', 'Drinking water station', 'Luggage storage'],
  nearbyTemple: 'Shri Ganesh Mandir, a 5-minute walk from the hotel.',
  nearbyRestaurants: ['Annapurna Veg Thali, a 4-minute walk', 'South Spice Dosa Cafe, an 8-minute walk'],
  autoRickshawOptions: [
    'Ask the front desk to call an auto-rickshaw for pickup at the entrance.',
    'Walk 3 minutes to the auto-rickshaw stand outside the main market.',
  ],
};
