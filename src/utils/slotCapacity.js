import { SlotBooking } from '../models/SlotBooking.js';
import { AppError } from './AppError.js';

export async function ensureSlotDocument(date, timeSlot) {
  try {
    await SlotBooking.updateOne(
      { date, timeSlot },
      { $setOnInsert: { date, timeSlot, bookedCount: 0 } },
      { upsert: true }
    );
  } catch (err) {
    if (err?.code !== 11000) {
      throw err;
    }
  }
}

export async function reserveSlotAtomically(date, timeSlot, maxCapacity) {
  await ensureSlotDocument(date, timeSlot);

  const reserved = await SlotBooking.findOneAndUpdate(
    { date, timeSlot, bookedCount: { $lt: maxCapacity } },
    { $inc: { bookedCount: 1 } },
    { new: true }
  );

  if (!reserved) {
    throw new AppError(
      'Selected time slot is full. Please choose another slot or date.',
      409,
      'SLOT_FULL'
    );
  }

  return reserved;
}

export async function releaseSlotAtomically(date, timeSlot) {
  await SlotBooking.findOneAndUpdate(
    { date, timeSlot, bookedCount: { $gt: 0 } },
    { $inc: { bookedCount: -1 } }
  );
}
