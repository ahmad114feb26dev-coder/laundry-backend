import { Order } from '../models/Order.js';
import { AppError } from '../utils/AppError.js';
import { addDaysToDateString, getKarachiNowParts } from '../utils/timeSlots.js';

const PICKUP_DONE_STATUSES = ['picked_up', 'processing', 'ready', 'out_for_delivery', 'delivered'];

function getKarachiTodayRange(now = new Date()) {
  const { dateString: todayStr } = getKarachiNowParts(now);
  const tomorrowStr = addDaysToDateString(todayStr, 1);
  return {
    startOfToday: new Date(`${todayStr}T00:00:00.000+05:00`),
    startOfTomorrow: new Date(`${tomorrowStr}T00:00:00.000+05:00`),
  };
}

/**
 * Shapes an order for the rider view.
 * Privacy rule: completed tasks NEVER include customer phone numbers.
 */
function sanitizeOrderForRider(doc, riderId, { isCompletedView = false } = {}) {
  const obj = typeof doc.toJSON === 'function' ? doc.toJSON() : { ...doc };
  const riderIdStr = riderId.toString();

  const isPickupRider =
    obj.pickupRiderId &&
    (obj.pickupRiderId._id?.toString() || obj.pickupRiderId.toString()) === riderIdStr;
  const isDeliveryRider =
    obj.deliveryRiderId &&
    (obj.deliveryRiderId._id?.toString() || obj.deliveryRiderId.toString()) === riderIdStr;

  const hasActiveLeg =
    (isPickupRider && obj.status === 'confirmed') ||
    (isDeliveryRider && (obj.status === 'ready' || obj.status === 'out_for_delivery'));

  const hidePhone = isCompletedView || !hasActiveLeg;

  const customerName = obj.customerId?.name || 'Customer';

  const result = {
    _id: obj._id,
    orderNumber: obj.orderNumber,
    customerName,
    itemsCount: (obj.items || []).reduce((sum, i) => sum + i.quantity, 0),
    items: (obj.items || []).map((item) => ({
      itemName: item.itemName,
      serviceType: item.serviceType,
      category: item.category,
      quantity: item.quantity,
      lineTotal: item.lineTotal,
    })),
    subtotal: obj.subtotal,
    discount: obj.discount ?? 0,
    deliveryCharge: obj.deliveryCharge,
    totalAmount: obj.totalAmount,
    paymentMethod: obj.paymentMethod,
    paymentStatus: obj.paymentStatus,
    cashCollected: obj.cashCollected ?? 0,
    pickupDate: obj.pickupDate,
    timeSlot: obj.timeSlot,
    address: obj.address,
    instructions: obj.instructions ?? '',
    status: obj.status,
    pickedUpAt: obj.pickedUpAt ?? null,
    deliveredAt: obj.deliveredAt ?? null,
    failedAttempts: (obj.failedAttempts || []).map((a) => ({
      leg: a.leg,
      reason: a.reason,
      at: a.at,
    })),
    leg:
      isDeliveryRider && ['ready', 'out_for_delivery', 'delivered'].includes(obj.status)
        ? 'delivery'
        : 'pickup',
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };

  if (!hidePhone) {
    result.contactPhone = obj.contactPhone;
  }

  return result;
}

export async function listRiderTasks(riderId, { type = 'pickup' }) {
  const pickupFilter = { pickupRiderId: riderId, status: 'confirmed' };
  const deliveryFilter = {
    deliveryRiderId: riderId,
    status: { $in: ['ready', 'out_for_delivery'] },
  };
  const completedFilter = {
    $or: [
      { pickupRiderId: riderId, status: { $in: PICKUP_DONE_STATUSES } },
      { deliveryRiderId: riderId, status: 'delivered' },
    ],
  };

  let activeFilter = pickupFilter;
  let sort = { pickupDate: 1, timeSlot: 1, createdAt: 1 };

  if (type === 'delivery') {
    activeFilter = deliveryFilter;
    sort = { status: -1, updatedAt: -1 };
  } else if (type === 'completed') {
    activeFilter = completedFilter;
    sort = { updatedAt: -1 };
  }

  const { startOfToday, startOfTomorrow } = getKarachiTodayRange();

  const [orders, pickupCount, deliveryCount, completedCount, todayCashAgg] = await Promise.all([
    Order.find(activeFilter)
      .populate('customerId', 'name')
      .sort(sort)
      .limit(50),
    Order.countDocuments(pickupFilter),
    Order.countDocuments(deliveryFilter),
    Order.countDocuments(completedFilter),
    Order.aggregate([
      {
        $match: {
          deliveryRiderId: riderId,
          status: 'delivered',
          deliveredAt: { $gte: startOfToday, $lt: startOfTomorrow },
        },
      },
      {
        $group: {
          _id: null,
          cashCollected: { $sum: '$cashCollected' },
          deliveredCount: { $sum: 1 },
        },
      },
    ]),
  ]);

  const isCompletedView = type === 'completed';

  return {
    type,
    tasks: orders.map((order) => sanitizeOrderForRider(order, riderId, { isCompletedView })),
    counts: {
      pickup: pickupCount,
      delivery: deliveryCount,
      completed: completedCount,
    },
    todaySummary: {
      cashCollected: todayCashAgg[0]?.cashCollected || 0,
      deliveredCount: todayCashAgg[0]?.deliveredCount || 0,
    },
  };
}

export async function markOrderPickedUp(orderId, riderId) {
  const now = new Date();

  const updated = await Order.findOneAndUpdate(
    { _id: orderId, pickupRiderId: riderId, status: 'confirmed' },
    {
      $set: { status: 'picked_up', pickedUpAt: now },
      $inc: { version: 1 },
      $push: {
        statusHistory: {
          status: 'picked_up',
          changedBy: riderId,
          changedAt: now,
          note: 'Picked up by rider',
        },
      },
    },
    { new: true }
  ).populate('customerId', 'name');

  if (updated) {
    return sanitizeOrderForRider(updated, riderId, { isCompletedView: true });
  }

  // Determine whether order belongs to another rider (404) or was already updated (409/400)
  const ownedOrder = await Order.findOne({ _id: orderId, pickupRiderId: riderId }).select('status');
  if (!ownedOrder) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  if (PICKUP_DONE_STATUSES.includes(ownedOrder.status)) {
    throw new AppError('Order has already been picked up', 409, 'ALREADY_PICKED_UP');
  }

  throw new AppError(
    `Cannot mark picked up from status "${ownedOrder.status}"`,
    400,
    'INVALID_STATUS_TRANSITION'
  );
}

export async function startOrderDelivery(orderId, riderId) {
  const now = new Date();

  const updated = await Order.findOneAndUpdate(
    { _id: orderId, deliveryRiderId: riderId, status: 'ready' },
    {
      $set: { status: 'out_for_delivery' },
      $inc: { version: 1 },
      $push: {
        statusHistory: {
          status: 'out_for_delivery',
          changedBy: riderId,
          changedAt: now,
          note: 'Rider started delivery',
        },
      },
    },
    { new: true }
  ).populate('customerId', 'name');

  if (updated) {
    return sanitizeOrderForRider(updated, riderId, { isCompletedView: false });
  }

  const ownedOrder = await Order.findOne({ _id: orderId, deliveryRiderId: riderId }).select(
    'status'
  );
  if (!ownedOrder) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  if (ownedOrder.status === 'out_for_delivery' || ownedOrder.status === 'delivered') {
    throw new AppError('Delivery has already been started', 409, 'ALREADY_STARTED');
  }

  throw new AppError(
    `Cannot start delivery from status "${ownedOrder.status}"`,
    400,
    'INVALID_STATUS_TRANSITION'
  );
}

export async function markOrderDelivered(orderId, riderId, { cashCollected }) {
  const ownedOrder = await Order.findOne({ _id: orderId, deliveryRiderId: riderId }).select(
    'status totalAmount paymentStatus'
  );

  if (!ownedOrder) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  if (ownedOrder.status === 'delivered') {
    throw new AppError('Order has already been delivered', 409, 'ALREADY_DELIVERED');
  }

  if (ownedOrder.status !== 'out_for_delivery') {
    throw new AppError(
      'Order must be out_for_delivery before marking as delivered',
      400,
      'INVALID_STATUS_TRANSITION'
    );
  }

  // COD rule: unpaid order requires confirming exact totalAmount to mark paid
  if (ownedOrder.paymentStatus !== 'paid' && cashCollected !== ownedOrder.totalAmount) {
    throw new AppError(
      `Collected cash (Rs. ${cashCollected}) must match the exact order total of Rs. ${ownedOrder.totalAmount}`,
      400,
      'INVALID_CASH_AMOUNT'
    );
  }

  const now = new Date();
  const note =
    ownedOrder.paymentStatus === 'paid'
      ? 'Delivered by rider (already paid)'
      : `Delivered by rider • COD Rs. ${cashCollected} collected`;

  const updated = await Order.findOneAndUpdate(
    { _id: orderId, deliveryRiderId: riderId, status: 'out_for_delivery' },
    {
      $set: {
        status: 'delivered',
        deliveredAt: now,
        cashCollected,
        paymentStatus: 'paid',
      },
      $inc: { version: 1 },
      $push: {
        statusHistory: {
          status: 'delivered',
          changedBy: riderId,
          changedAt: now,
          note,
        },
      },
    },
    { new: true }
  ).populate('customerId', 'name');

  if (!updated) {
    throw new AppError('Order has already been delivered', 409, 'ALREADY_DELIVERED');
  }

  // Completed order: strip phone in response
  return sanitizeOrderForRider(updated, riderId, { isCompletedView: true });
}

export async function recordRiderFailedAttempt(orderId, riderId, { reason }) {
  const order = await Order.findOne({
    _id: orderId,
    $or: [{ pickupRiderId: riderId }, { deliveryRiderId: riderId }],
  });

  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  const riderIdStr = riderId.toString();
  const isPickupRider = order.pickupRiderId?.toString() === riderIdStr;
  const isDeliveryRider = order.deliveryRiderId?.toString() === riderIdStr;

  let leg = null;
  if (isPickupRider && order.status === 'confirmed') {
    leg = 'pickup';
  } else if (isDeliveryRider && (order.status === 'ready' || order.status === 'out_for_delivery')) {
    leg = 'delivery';
  }

  if (!leg) {
    throw new AppError(
      'Failed attempt can only be recorded for an active assigned pickup or delivery',
      400,
      'INVALID_STATUS_FOR_FAILED_ATTEMPT'
    );
  }

  const now = new Date();
  const updated = await Order.findOneAndUpdate(
    { _id: orderId, status: order.status },
    {
      $inc: { version: 1 },
      $push: {
        failedAttempts: {
          leg,
          reason: reason.trim(),
          riderId,
          at: now,
        },
      },
    },
    { new: true }
  ).populate('customerId', 'name');

  return sanitizeOrderForRider(updated, riderId, { isCompletedView: false });
}
