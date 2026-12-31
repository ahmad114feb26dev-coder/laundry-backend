import mongoose from 'mongoose';

const counterSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      required: true,
    },
    seq: {
      type: Number,
      default: 0,
    },
  },
  {
    collection: 'counters',
    versionKey: false,
  }
);

export const Counter = mongoose.model('Counter', counterSchema);

export async function getNextOrderNumber() {
  const counter = await Counter.findOneAndUpdate(
    { _id: 'orderNumber' },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  return `LD-${String(counter.seq).padStart(6, '0')}`;
}
