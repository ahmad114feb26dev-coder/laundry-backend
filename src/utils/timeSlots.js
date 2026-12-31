import { MAX_BOOKING_DAYS_AHEAD, ORDER_TIMEZONE } from '../config/orderConfig.js';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Returns the current date string (YYYY-MM-DD) and time parts in Asia/Karachi timezone.
 */
export function getKarachiNowParts(now = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: ORDER_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const parts = {};
  for (const part of formatter.formatToParts(now)) {
    if (part.type !== 'literal') {
      parts[part.type] = part.value;
    }
  }

  const hour = Number(parts.hour === '24' ? '0' : parts.hour);
  const minute = Number(parts.minute);
  const dateString = `${parts.year}-${parts.month}-${parts.day}`;

  return {
    dateString,
    hour,
    minute,
    totalMinutes: hour * 60 + minute,
  };
}

export function isValidCalendarDateString(dateStr) {
  if (typeof dateStr !== 'string' || !DATE_REGEX.test(dateStr)) {
    return false;
  }
  const [year, month, day] = dateStr.split('-').map(Number);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  return (
    utcDate.getUTCFullYear() === year &&
    utcDate.getUTCMonth() === month - 1 &&
    utcDate.getUTCDate() === day
  );
}

export function parseDateStringToUtcMs(dateStr) {
  const [year, month, day] = dateStr.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

export function addDaysToDateString(dateStr, days) {
  const ms = parseDateStringToUtcMs(dateStr) + days * 24 * 60 * 60 * 1000;
  const d = new Date(ms);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function getDayDifferenceFromToday(pickupDate, now = new Date()) {
  const { dateString: today } = getKarachiNowParts(now);
  const diffMs = parseDateStringToUtcMs(pickupDate) - parseDateStringToUtcMs(today);
  return Math.round(diffMs / (24 * 60 * 60 * 1000));
}

export function validatePickupDateWindow(pickupDate, now = new Date()) {
  if (!isValidCalendarDateString(pickupDate)) {
    return { valid: false, reason: 'INVALID_DATE', message: 'Pickup date must be a valid YYYY-MM-DD date' };
  }

  const diffDays = getDayDifferenceFromToday(pickupDate, now);
  if (diffDays < 0) {
    return { valid: false, reason: 'PAST_DATE', message: 'Pickup date cannot be in the past' };
  }
  if (diffDays > MAX_BOOKING_DAYS_AHEAD) {
    return {
      valid: false,
      reason: 'OUT_OF_WINDOW',
      message: `Pickup date must be within ${MAX_BOOKING_DAYS_AHEAD} days from today`,
    };
  }

  return { valid: true, diffDays };
}

/**
 * A time slot is considered passed once its start hour has been reached on today's date in Asia/Karachi.
 */
export function isSlotPast(pickupDate, slotConfig, now = new Date()) {
  const karachiNow = getKarachiNowParts(now);
  if (pickupDate < karachiNow.dateString) {
    return true;
  }
  if (pickupDate > karachiNow.dateString) {
    return false;
  }
  return karachiNow.totalMinutes >= slotConfig.startHour * 60;
}
