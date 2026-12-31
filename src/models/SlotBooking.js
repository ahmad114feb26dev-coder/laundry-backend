import mongoose from 'mongoose';
import { TIME_SLOT_IDS } from '../config/orderConfig.js';

const slotBookingSchema = new mongoose.Schema(
  {
    date: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    timeSlot: {
      type: String,
      required: true,
      enum: TIME_SLOT_IDS,
    },
    bookedCount: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
  },
  {
    timestamps: true,
    collection: 'slotbookings',
  }
);

slotBookingSchema.index({ date: 1, timeSlot: 1 }, { unique: true });

export const SlotBooking = mongoose.model('SlotBooking', slotBookingSchema);
