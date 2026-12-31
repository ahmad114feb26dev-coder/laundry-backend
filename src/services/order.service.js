import crypto from 'node:crypto';
import { Order } from '../models/Order.js';
import { Service } from '../models/Service.js';
import { SlotBooking } from '../models/SlotBooking.js';
import { getNextOrderNumber } from '../models/Counter.js';
import { getOrderConfig, getSlotConfigById } from '../config/orderConfig.js';
import {
  addDaysToDateString,
  getKarachiNowParts,
  isSlotPast,
  validatePickupDateWindow,
} from '../utils/timeSlots.js';
import { releaseSlotAtomically, reserveSlotAtomically } from '../utils/slotCapacity.js';
import { AppError } from '../utils/AppError.js';

// Deduplicates simultaneous in-flight double-click bursts sharing the same (customerId, idempotencyKey)
// so duplicate requests never consume extra slot capacity before the first insert completes.
const inFlightOrderCreations = new Map();

const PAST_ORDER_STATUSES = ['delivered', 'cancelled'];

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Strips internal staff fields (adminNotes, customerId, riderId, changedBy, editedBy, idempotencyKey)
 * so customer order responses never leak internal user IDs or staff notes.
 */
function sanitizeOrderForCustomer(doc) {
  const obj = typeof doc.toJSON === 'function' ? doc.toJSON() : { ...doc };

  return {
    _id: obj._id,
    orderNumber: obj.orderNumber,
    items: (obj.items || []).map((item) => ({
      serviceId: item.serviceId,
      itemName: item.itemName,
      serviceType: item.serviceType,
      category: item.category,
      pricePerPiece: item.pricePerPiece,
      quantity: item.quantity,
      lineTotal: item.lineTotal,
    })),
    subtotal: obj.subtotal,
    discount: obj.discount ?? 0,
    deliveryCharge: obj.deliveryCharge,
    totalAmount: obj.totalAmount,
    pickupDate: obj.pickupDate,
    timeSlot: obj.timeSlot,
    address: obj.address,
    contactPhone: obj.contactPhone,
    instructions: obj.instructions ?? '',
    paymentMethod: obj.paymentMethod,
    paymentStatus: obj.paymentStatus,
    status: obj.status,
    statusHistory: (obj.statusHistory || []).map((entry) => ({
      status: entry.status,
      changedAt: entry.changedAt,
      note: entry.note || '',
    })),
    billEdits: (obj.billEdits || []).map((edit) => ({
      oldItems: edit.oldItems,
      newItems: edit.newItems,
      oldTotal: edit.oldTotal,
      newTotal: edit.newTotal,
      oldDiscount: edit.oldDiscount ?? 0,
      newDiscount: edit.newDiscount ?? 0,
      reason: edit.reason,
      editedAt: edit.editedAt,
    })),
    deliveredAt: obj.deliveredAt ?? null,
    version: obj.version ?? 1,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
}

export async function getAvailableTimeSlots(requestedDate, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const config = getOrderConfig();
  const karachiNow = getKarachiNowParts(now);
  const targetDate = requestedDate || karachiNow.dateString;

  const dateValidation = validatePickupDateWindow(targetDate, now);
  if (!dateValidation.valid) {
    throw new AppError(dateValidation.message, 400, dateValidation.reason);
  }

  const bookings = await SlotBooking.find({ date: targetDate }).lean();
  const bookingMap = new Map(bookings.map((b) => [b.timeSlot, b.bookedCount]));

  const slots = config.slots.map((slot) => {
    const bookedCount = bookingMap.get(slot.id) || 0;
    const remainingCapacity = Math.max(0, slot.maxCapacity - bookedCount);
    const isPast = isSlotPast(targetDate, slot, now);
    const isFull = remainingCapacity <= 0;

    return {
      id: slot.id,
      label: slot.label,
      startHour: slot.startHour,
      endHour: slot.endHour,
      maxCapacity: slot.maxCapacity,
      bookedCount,
      remainingCapacity,
      isPast,
      isFull,
      available: !isPast && !isFull,
    };
  });

  return {
    date: targetDate,
    today: karachiNow.dateString,
    maxDate: addDaysToDateString(karachiNow.dateString, config.maxBookingDaysAhead),
    timezone: config.timezone,
    minOrderAmount: config.minOrderAmount,
    deliveryCharge: config.deliveryCharge,
    currency: config.currency,
    slots,
  };
}

function mergeOrderItems(rawItems) {
  const merged = new Map();

  for (const item of rawItems) {
    const key = item.serviceId;
    const nextQty = (merged.get(key) || 0) + item.quantity;
    if (nextQty > 100) {
      throw new AppError(
        'Combined quantity for a single service cannot exceed 100 pieces',
        400,
        'QUANTITY_LIMIT_EXCEEDED'
      );
    }
    merged.set(key, nextQty);
  }

  return Array.from(merged.entries()).map(([serviceId, quantity]) => ({
    serviceId,
    quantity,
  }));
}

export async function createCustomerOrder(
  customerId,
  payload,
  headerIdempotencyKey = null,
  options = {}
) {
  const now = options.now instanceof Date ? options.now : new Date();
  const config = getOrderConfig();

  const rawKey =
    (typeof headerIdempotencyKey === 'string' && headerIdempotencyKey.trim()) ||
    payload.idempotencyKey ||
    '';

  if (rawKey && (rawKey.length < 8 || rawKey.length > 128)) {
    throw new AppError(
      'Idempotency key must be between 8 and 128 characters',
      400,
      'INVALID_IDEMPOTENCY_KEY'
    );
  }

  const idempotencyKey = rawKey || crypto.randomUUID();
  const lockKey = `${customerId.toString()}:${idempotencyKey}`;

  if (inFlightOrderCreations.has(lockKey)) {
    const sharedResult = await inFlightOrderCreations.get(lockKey);
    return {
      order: sharedResult.order,
      isReplay: true,
    };
  }

  const executionPromise = executeCreateCustomerOrder({
    customerId,
    payload,
    idempotencyKey,
    now,
    config,
  });

  inFlightOrderCreations.set(lockKey, executionPromise);

  try {
    return await executionPromise;
  } finally {
    inFlightOrderCreations.delete(lockKey);
  }
}

async function executeCreateCustomerOrder({ customerId, payload, idempotencyKey, now, config }) {
  // Fast-path idempotency check before reserving slot capacity
  const existingOrder = await Order.findOne({ customerId, idempotencyKey });
  if (existingOrder) {
    return {
      order: sanitizeOrderForCustomer(existingOrder),
      isReplay: true,
    };
  }

  // 1. Validate pickup date window (Asia/Karachi, today through +7 days)
  const dateCheck = validatePickupDateWindow(payload.pickupDate, now);
  if (!dateCheck.valid) {
    throw new AppError(dateCheck.message, 400, dateCheck.reason);
  }

  // 2. Validate time slot exists and has not passed
  const slotConfig = getSlotConfigById(payload.timeSlot, config);
  if (!slotConfig) {
    throw new AppError('Invalid time slot', 400, 'INVALID_TIME_SLOT');
  }

  if (isSlotPast(payload.pickupDate, slotConfig, now)) {
    throw new AppError(
      'Selected time slot has already passed. Please choose an upcoming slot.',
      400,
      'PAST_TIME_SLOT'
    );
  }

  // 3. Merge duplicate service items and fetch authoritative DB prices
  const mergedItems = mergeOrderItems(payload.items);
  const serviceIds = mergedItems.map((i) => i.serviceId);

  const activeServices = await Service.find({
    _id: { $in: serviceIds },
    isActive: true,
    isDeleted: false,
  }).lean();

  if (activeServices.length !== serviceIds.length) {
    throw new AppError(
      'One or more selected services are inactive, deleted, or unavailable',
      400,
      'UNAVAILABLE_SERVICE'
    );
  }

  const serviceMap = new Map(activeServices.map((s) => [s._id.toString(), s]));

  let subtotal = 0;
  const orderItemsSnapshot = mergedItems.map(({ serviceId, quantity }) => {
    const srv = serviceMap.get(serviceId);
    const lineTotal = srv.pricePerPiece * quantity;
    subtotal += lineTotal;

    return {
      serviceId: srv._id,
      itemName: srv.itemName,
      serviceType: srv.serviceType,
      category: srv.category,
      pricePerPiece: srv.pricePerPiece,
      quantity,
      lineTotal,
    };
  });

  if (subtotal < config.minOrderAmount) {
    throw new AppError(
      `Minimum order amount is Rs. ${config.minOrderAmount} (current subtotal: Rs. ${subtotal})`,
      400,
      'BELOW_MINIMUM_ORDER'
    );
  }

  const deliveryCharge = config.deliveryCharge;
  const totalAmount = subtotal + deliveryCharge;

  // 4. Atomically reserve slot capacity
  await reserveSlotAtomically(payload.pickupDate, payload.timeSlot, slotConfig.maxCapacity);

  try {
    const orderNumber = await getNextOrderNumber();

    const order = await Order.create({
      orderNumber,
      customerId,
      items: orderItemsSnapshot,
      subtotal,
      deliveryCharge,
      totalAmount,
      pickupDate: payload.pickupDate,
      timeSlot: payload.timeSlot,
      address: {
        houseNo: payload.address.houseNo,
        street: payload.address.street,
        phase: payload.address.phase,
        landmark: payload.address.landmark ?? '',
      },
      contactPhone: payload.contactPhone,
      instructions: payload.instructions ?? '',
      paymentMethod: 'cod',
      paymentStatus: 'unpaid',
      status: 'pending',
      statusHistory: [
        {
          status: 'pending',
          changedBy: customerId,
          changedAt: now,
          note: 'Order placed by customer',
        },
      ],
      pickupRiderId: null,
      deliveryRiderId: null,
      version: 1,
      idempotencyKey,
    });

    return {
      order: sanitizeOrderForCustomer(order),
      isReplay: false,
    };
  } catch (err) {
    // Always release the slot if order creation failed
    await releaseSlotAtomically(payload.pickupDate, payload.timeSlot);

    // Handle concurrent duplicate double-click race on unique (customerId, idempotencyKey)
    if (err?.code === 11000 && err?.keyPattern?.idempotencyKey) {
      const winnerOrder = await Order.findOne({ customerId, idempotencyKey });
      if (winnerOrder) {
        return {
          order: sanitizeOrderForCustomer(winnerOrder),
          isReplay: true,
        };
      }
    }

    throw err;
  }
}

export async function listCustomerOrders(
  customerId,
  { type = 'all', status = 'all', search = '', dateFrom, dateTo, page = 1, limit = 10 }
) {
  const filter = { customerId };

  if (type === 'active') {
    filter.status = { $nin: PAST_ORDER_STATUSES };
  } else if (type === 'past') {
    filter.status = { $in: PAST_ORDER_STATUSES };
  } else if (status && status !== 'all') {
    filter.status = status;
  }

  if (search) {
    filter.orderNumber = new RegExp(escapeRegex(search), 'i');
  }

  if (dateFrom || dateTo) {
    filter.createdAt = {};
    if (dateFrom) {
      filter.createdAt.$gte = new Date(`${dateFrom}T00:00:00.000+05:00`);
    }
    if (dateTo) {
      const nextDay = addDaysToDateString(dateTo, 1);
      filter.createdAt.$lt = new Date(`${nextDay}T00:00:00.000+05:00`);
    }
  }

  const skip = (page - 1) * limit;

  const [orders, total, activeCount, pastCount] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Order.countDocuments(filter),
    Order.countDocuments({ customerId, status: { $nin: PAST_ORDER_STATUSES } }),
    Order.countDocuments({ customerId, status: { $in: PAST_ORDER_STATUSES } }),
  ]);

  return {
    orders: orders.map((o) => sanitizeOrderForCustomer(o)),
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
    counts: {
      active: activeCount,
      past: pastCount,
      all: activeCount + pastCount,
    },
  };
}

export async function getCustomerOrderById(orderId, customerId) {
  const order = await Order.findOne({ _id: orderId, customerId });

  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  return sanitizeOrderForCustomer(order);
}

export async function cancelCustomerOrder(orderId, customerId) {
  const existing = await Order.findOne({ _id: orderId, customerId }).select('status');

  if (!existing) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  if (existing.status !== 'pending') {
    throw new AppError(
      'Only pending orders can be cancelled',
      400,
      'ORDER_NOT_CANCELLABLE'
    );
  }

  const cancelledOrder = await Order.findOneAndUpdate(
    { _id: orderId, customerId, status: 'pending' },
    {
      $set: { status: 'cancelled' },
      $inc: { version: 1 },
      $push: {
        statusHistory: {
          status: 'cancelled',
          changedBy: customerId,
          changedAt: new Date(),
          note: 'Cancelled by customer',
        },
      },
    },
    { new: true }
  );

  if (!cancelledOrder) {
    throw new AppError(
      'Only pending orders can be cancelled',
      400,
      'ORDER_NOT_CANCELLABLE'
    );
  }

  // Free the reserved pickup slot atomically
  await releaseSlotAtomically(cancelledOrder.pickupDate, cancelledOrder.timeSlot);

  return sanitizeOrderForCustomer(cancelledOrder);
}
