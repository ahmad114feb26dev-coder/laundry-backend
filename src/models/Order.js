import mongoose from 'mongoose';
import { DHA_PHASES } from './User.js';
import { SERVICE_CATEGORIES, SERVICE_TYPES } from './Service.js';
import { TIME_SLOT_IDS } from '../config/orderConfig.js';
import { PAKISTAN_PHONE_REGEX } from '../utils/phone.js';

export const ORDER_STATUSES = Object.freeze([
  'pending',
  'confirmed',
  'picked_up',
  'processing',
  'ready',
  'out_for_delivery',
  'delivered',
  'cancelled',
]);

export const ALLOWED_STATUS_TRANSITIONS = Object.freeze({
  pending: ['confirmed', 'cancelled'],
  confirmed: ['picked_up', 'cancelled'],
  picked_up: ['processing'],
  processing: ['ready'],
  ready: ['out_for_delivery'],
  out_for_delivery: ['delivered'],
  delivered: [],
  cancelled: [],
});

export const BILL_EDITABLE_STATUSES = Object.freeze(['picked_up', 'processing']);

export const PAYMENT_METHODS = Object.freeze(['cod']);
export const PAYMENT_STATUSES = Object.freeze(['unpaid', 'paid']);

const orderItemSchema = new mongoose.Schema(
  {
    serviceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Service',
      required: true,
    },
    itemName: {
      type: String,
      required: true,
      trim: true,
    },
    serviceType: {
      type: String,
      required: true,
      enum: SERVICE_TYPES,
    },
    category: {
      type: String,
      required: true,
      enum: SERVICE_CATEGORIES,
    },
    pricePerPiece: {
      type: Number,
      required: true,
      min: 1,
      validate: { validator: Number.isInteger, message: 'pricePerPiece must be whole PKR' },
    },
    quantity: {
      type: Number,
      required: true,
      min: 1,
      max: 100,
      validate: { validator: Number.isInteger, message: 'quantity must be a whole number' },
    },
    lineTotal: {
      type: Number,
      required: true,
      min: 1,
      validate: { validator: Number.isInteger, message: 'lineTotal must be whole PKR' },
    },
  },
  { _id: false }
);

const addressSnapshotSchema = new mongoose.Schema(
  {
    houseNo: {
      type: String,
      required: true,
      trim: true,
      maxlength: 60,
    },
    street: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    phase: {
      type: Number,
      required: true,
      enum: DHA_PHASES,
    },
    landmark: {
      type: String,
      trim: true,
      maxlength: 120,
      default: '',
    },
  },
  { _id: false }
);

const statusHistoryEntrySchema = new mongoose.Schema(
  {
    status: {
      type: String,
      required: true,
      enum: ORDER_STATUSES,
    },
    changedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    changedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    note: {
      type: String,
      trim: true,
      maxlength: 300,
      default: '',
    },
  },
  { _id: false }
);

const billEditEntrySchema = new mongoose.Schema(
  {
    oldItems: {
      type: [orderItemSchema],
      required: true,
    },
    newItems: {
      type: [orderItemSchema],
      required: true,
    },
    oldTotal: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: Number.isInteger, message: 'oldTotal must be whole PKR' },
    },
    newTotal: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: Number.isInteger, message: 'newTotal must be whole PKR' },
    },
    oldDiscount: {
      type: Number,
      default: 0,
      min: 0,
    },
    newDiscount: {
      type: Number,
      default: 0,
      min: 0,
    },
    reason: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    editedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    editedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
  },
  { _id: false }
);

const failedAttemptSchema = new mongoose.Schema(
  {
    leg: {
      type: String,
      required: true,
      enum: ['pickup', 'delivery'],
    },
    reason: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    riderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    at: {
      type: Date,
      required: true,
      default: Date.now,
    },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    orderNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    items: {
      type: [orderItemSchema],
      required: true,
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length >= 1,
        message: 'At least one item is required',
      },
    },
    subtotal: {
      type: Number,
      required: true,
      min: 1,
      validate: { validator: Number.isInteger, message: 'subtotal must be whole PKR' },
    },
    discount: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: { validator: Number.isInteger, message: 'discount must be whole PKR' },
    },
    deliveryCharge: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: Number.isInteger, message: 'deliveryCharge must be whole PKR' },
    },
    totalAmount: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: Number.isInteger, message: 'totalAmount must be whole PKR' },
    },
    pickupDate: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    timeSlot: {
      type: String,
      required: true,
      enum: TIME_SLOT_IDS,
    },
    address: {
      type: addressSnapshotSchema,
      required: true,
    },
    contactPhone: {
      type: String,
      required: true,
      trim: true,
      match: [PAKISTAN_PHONE_REGEX, 'Contact phone must be in +923XXXXXXXXX format'],
    },
    instructions: {
      type: String,
      trim: true,
      maxlength: 300,
      default: '',
    },
    adminNotes: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    paymentMethod: {
      type: String,
      enum: PAYMENT_METHODS,
      default: 'cod',
      required: true,
    },
    paymentStatus: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: 'unpaid',
      required: true,
    },
    status: {
      type: String,
      enum: ORDER_STATUSES,
      default: 'pending',
      required: true,
    },
    statusHistory: {
      type: [statusHistoryEntrySchema],
      required: true,
      default: [],
    },
    billEdits: {
      type: [billEditEntrySchema],
      required: true,
      default: [],
    },
    pickedUpAt: {
      type: Date,
      default: null,
    },
    deliveredAt: {
      type: Date,
      default: null,
    },
    cashCollected: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: { validator: Number.isInteger, message: 'cashCollected must be whole PKR' },
    },
    pickupRiderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    deliveryRiderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    failedAttempts: {
      type: [failedAttemptSchema],
      required: true,
      default: [],
    },
    version: {
      type: Number,
      required: true,
      default: 1,
      min: 1,
    },
    idempotencyKey: {
      type: String,
      required: true,
      trim: true,
      maxlength: 128,
    },
  },
  {
    timestamps: true,
    collection: 'orders',
    toJSON: {
      transform(_doc, ret) {
        delete ret.__v;
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret) {
        delete ret.__v;
        return ret;
      },
    },
  }
);

orderSchema.index(
  { customerId: 1, idempotencyKey: 1 },
  { unique: true, name: 'uniq_customer_idempotency' }
);
orderSchema.index({ customerId: 1, createdAt: -1 });
orderSchema.index({ status: 1, createdAt: -1 });
orderSchema.index({ pickupDate: 1 });
orderSchema.index({ status: 1, pickupDate: 1, timeSlot: 1 });
orderSchema.index({ deliveredAt: -1 });
orderSchema.index({ pickupRiderId: 1, status: 1 });
orderSchema.index({ deliveryRiderId: 1, status: 1 });

export const Order = mongoose.model('Order', orderSchema);
