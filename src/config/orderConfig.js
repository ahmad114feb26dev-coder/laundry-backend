import { env } from './env.js';

export const ORDER_TIMEZONE = 'Asia/Karachi';
export const MAX_BOOKING_DAYS_AHEAD = 7;

export const TIME_SLOT_IDS = Object.freeze(['9-12', '12-3', '3-6']);

export function getOrderConfig() {
  const defaultMaxCapacity = env.order.slotMaxCapacity;

  return {
    timezone: ORDER_TIMEZONE,
    maxBookingDaysAhead: MAX_BOOKING_DAYS_AHEAD,
    minOrderAmount: env.order.minOrderAmount,
    deliveryCharge: env.order.deliveryCharge,
    currency: 'PKR',
    slots: [
      {
        id: '9-12',
        label: '9:00 AM – 12:00 PM',
        startHour: 9,
        endHour: 12,
        maxCapacity: defaultMaxCapacity,
      },
      {
        id: '12-3',
        label: '12:00 PM – 3:00 PM',
        startHour: 12,
        endHour: 15,
        maxCapacity: defaultMaxCapacity,
      },
      {
        id: '3-6',
        label: '3:00 PM – 6:00 PM',
        startHour: 15,
        endHour: 18,
        maxCapacity: defaultMaxCapacity,
      },
    ],
  };
}

export function getSlotConfigById(slotId, config = getOrderConfig()) {
  return config.slots.find((slot) => slot.id === slotId) || null;
}
