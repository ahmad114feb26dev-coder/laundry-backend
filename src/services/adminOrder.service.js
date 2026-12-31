import {
  ALLOWED_STATUS_TRANSITIONS,
  BILL_EDITABLE_STATUSES,
  ORDER_STATUSES,
  Order,
} from '../models/Order.js';
import { Service } from '../models/Service.js';
import { User, USER_ROLES } from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import { releaseSlotAtomically } from '../utils/slotCapacity.js';
import { addDaysToDateString, getKarachiNowParts } from '../utils/timeSlots.js';

export const ADMIN_ORDER_TAB_STATUSES = Object.freeze({
  pending: ['pending', 'confirmed'],
  in_progress: ['picked_up', 'processing'],
  ready: ['ready', 'out_for_delivery'],
  delivered: ['delivered'],
  cancelled: ['cancelled'],
});

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getKarachiTodayRange(now = new Date()) {
  const { dateString: todayStr } = getKarachiNowParts(now);
  const tomorrowStr = addDaysToDateString(todayStr, 1);

  const startOfToday = new Date(`${todayStr}T00:00:00.000+05:00`);
  const startOfTomorrow = new Date(`${tomorrowStr}T00:00:00.000+05:00`);

  return { todayStr, startOfToday, startOfTomorrow };
}

function resolveStatusFilter({ tab, status }) {
  if (tab && tab !== 'all') {
    const grouped = ADMIN_ORDER_TAB_STATUSES[tab];
    if (grouped) {
      return grouped.length === 1 ? grouped[0] : { $in: grouped };
    }
  }

  if (!status || status === 'all') {
    return null;
  }

  if (status === 'in_progress') {
    return { $in: ADMIN_ORDER_TAB_STATUSES.in_progress };
  }

  const parts = status
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  for (const part of parts) {
    if (!ORDER_STATUSES.includes(part)) {
      throw new AppError(`Invalid status filter: ${part}`, 400, 'INVALID_STATUS_FILTER');
    }
  }

  return parts.length === 1 ? parts[0] : { $in: parts };
}

function populateAdminOrderQuery(query) {
  return query
    .populate('customerId', 'name phone address')
    .populate('pickupRiderId', 'name phone isActive')
    .populate('deliveryRiderId', 'name phone isActive')
    .populate('statusHistory.changedBy', 'name role')
    .populate('billEdits.editedBy', 'name role')
    .populate('failedAttempts.riderId', 'name phone');
}

async function computeTabCounts() {
  const grouped = await Order.aggregate([
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]);

  const byStatus = new Map(grouped.map((g) => [g._id, g.count]));
  const count = (s) => byStatus.get(s) || 0;

  const pending = count('pending') + count('confirmed');
  const in_progress = count('picked_up') + count('processing');
  const ready = count('ready') + count('out_for_delivery');
  const delivered = count('delivered');
  const cancelled = count('cancelled');
  const all = pending + in_progress + ready + delivered + cancelled;

  return {
    all,
    pending,
    in_progress,
    ready,
    delivered,
    cancelled,
  };
}

export async function getAdminOrderStats(options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const { todayStr, startOfToday, startOfTomorrow } = getKarachiTodayRange(now);

  const [tabCounts, todayOrders, todayDeliveredAgg] = await Promise.all([
    computeTabCounts(),
    Order.countDocuments({
      createdAt: { $gte: startOfToday, $lt: startOfTomorrow },
    }),
    Order.aggregate([
      {
        $match: {
          status: 'delivered',
          deliveredAt: { $gte: startOfToday, $lt: startOfTomorrow },
        },
      },
      {
        $group: {
          _id: null,
          count: { $sum: 1 },
          revenue: { $sum: '$totalAmount' },
        },
      },
    ]),
  ]);

  const todayDeliveredCount = todayDeliveredAgg[0]?.count || 0;
  const todayDeliveredRevenue = todayDeliveredAgg[0]?.revenue || 0;

  return {
    date: todayStr,
    timezone: 'Asia/Karachi',
    todayOrders,
    pendingCount: tabCounts.pending,
    inProgressCount: tabCounts.in_progress,
    readyCount: tabCounts.ready,
    deliveredCount: tabCounts.delivered,
    cancelledCount: tabCounts.cancelled,
    totalOrders: tabCounts.all,
    todayDeliveredCount,
    todayDeliveredRevenue,
    tabCounts,
  };
}

export async function listAdminOrders({
  tab,
  status = 'all',
  assignment = 'all',
  search = '',
  dateFrom,
  dateTo,
  page = 1,
  limit = 10,
}) {
  const andConditions = [];

  const statusCond = resolveStatusFilter({ tab, status });
  if (statusCond) {
    andConditions.push({ status: statusCond });
  }

  if (assignment === 'unassigned') {
    andConditions.push({
      $or: [
        { status: 'confirmed', pickupRiderId: null },
        { status: 'ready', deliveryRiderId: null },
      ],
    });
  } else if (assignment === 'assigned') {
    andConditions.push({
      $or: [{ pickupRiderId: { $ne: null } }, { deliveryRiderId: { $ne: null } }],
    });
  }

  if (dateFrom || dateTo) {
    const pickupDateFilter = {};
    if (dateFrom) pickupDateFilter.$gte = dateFrom;
    if (dateTo) pickupDateFilter.$lte = dateTo;
    andConditions.push({ pickupDate: pickupDateFilter });
  }

  if (search) {
    const regex = new RegExp(escapeRegex(search), 'i');
    const matchedCustomers = await User.find({
      $or: [{ name: regex }, { phone: regex }],
    })
      .select('_id')
      .lean();
    const customerIds = matchedCustomers.map((u) => u._id);

    const orClauses = [{ orderNumber: regex }, { contactPhone: regex }];
    if (customerIds.length > 0) {
      orClauses.push({ customerId: { $in: customerIds } });
    }
    andConditions.push({ $or: orClauses });
  }

  const filter = andConditions.length > 0 ? { $and: andConditions } : {};
  const skip = (page - 1) * limit;

  const [orders, total, tabCounts, unassignedCount] = await Promise.all([
    Order.find(filter)
      .populate('customerId', 'name phone')
      .populate('pickupRiderId', 'name phone')
      .populate('deliveryRiderId', 'name phone')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    Order.countDocuments(filter),
    computeTabCounts(),
    Order.countDocuments({
      $or: [
        { status: 'confirmed', pickupRiderId: null },
        { status: 'ready', deliveryRiderId: null },
      ],
    }),
  ]);

  return {
    orders: orders.map((o) => o.toJSON()),
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
    tabCounts,
    unassignedCount,
  };
}

export async function getAdminOrderById(orderId) {
  const order = await populateAdminOrderQuery(Order.findById(orderId));
  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  return {
    order: order.toJSON(),
    allowedNextStatuses: ALLOWED_STATUS_TRANSITIONS[order.status] || [],
    canEditBill: BILL_EDITABLE_STATUSES.includes(order.status),
  };
}

export async function updateAdminOrderStatus(orderId, payload, adminId) {
  const order = await Order.findById(orderId);
  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  if (order.status === 'delivered' || order.status === 'cancelled') {
    throw new AppError(
      `Cannot update status of a ${order.status} order`,
      400,
      'ORDER_IMMUTABLE'
    );
  }

  const allowedNext = ALLOWED_STATUS_TRANSITIONS[order.status] || [];
  if (!allowedNext.includes(payload.status)) {
    throw new AppError(
      `Invalid status transition from "${order.status}" to "${payload.status}"`,
      400,
      'INVALID_STATUS_TRANSITION'
    );
  }

  const trimmedNote = (payload.note || '').trim();
  if (payload.status === 'cancelled' && trimmedNote.length < 3) {
    throw new AppError(
      'Cancellation reason is required (minimum 3 characters)',
      400,
      'CANCELLATION_REASON_REQUIRED'
    );
  }

  const now = new Date();
  const setFields = {
    status: payload.status,
  };

  if (payload.status === 'picked_up') {
    setFields.pickedUpAt = now;
  }

  if (payload.status === 'delivered') {
    setFields.deliveredAt = now;
  }

  if (payload.adminNotes !== undefined) {
    setFields.adminNotes = payload.adminNotes;
  }

  const updated = await populateAdminOrderQuery(
    Order.findOneAndUpdate(
      { _id: orderId, version: payload.version, status: order.status },
      {
        $set: setFields,
        $inc: { version: 1 },
        $push: {
          statusHistory: {
            status: payload.status,
            changedBy: adminId,
            changedAt: now,
            note: trimmedNote,
          },
        },
      },
      { new: true }
    )
  );

  if (!updated) {
    throw new AppError(
      'This order was updated by another user. Please refresh and try again.',
      409,
      'VERSION_CONFLICT'
    );
  }

  if (payload.status === 'cancelled') {
    await releaseSlotAtomically(updated.pickupDate, updated.timeSlot);
  }

  return {
    order: updated.toJSON(),
    allowedNextStatuses: ALLOWED_STATUS_TRANSITIONS[updated.status] || [],
    canEditBill: BILL_EDITABLE_STATUSES.includes(updated.status),
  };
}

function mergeBillItems(rawItems) {
  const merged = new Map();
  for (const item of rawItems) {
    const nextQty = (merged.get(item.serviceId) || 0) + item.quantity;
    if (nextQty > 100) {
      throw new AppError(
        'Combined quantity for a single item cannot exceed 100 pieces',
        400,
        'QUANTITY_LIMIT_EXCEEDED'
      );
    }
    merged.set(item.serviceId, nextQty);
  }
  return Array.from(merged.entries()).map(([serviceId, quantity]) => ({
    serviceId,
    quantity,
  }));
}

export async function editAdminOrderBill(orderId, payload, adminId) {
  const order = await Order.findById(orderId);
  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  if (order.status === 'delivered' || order.status === 'cancelled') {
    throw new AppError(
      `Cannot edit bill of a ${order.status} order`,
      400,
      'ORDER_IMMUTABLE'
    );
  }

  if (!BILL_EDITABLE_STATUSES.includes(order.status)) {
    throw new AppError(
      'Bill can only be edited when order status is picked_up or processing',
      400,
      'BILL_EDIT_NOT_ALLOWED'
    );
  }

  const mergedItems = mergeBillItems(payload.items);

  const existingItemMap = new Map(
    order.items.map((item) => [item.serviceId.toString(), item.toObject()])
  );

  const newServiceIds = mergedItems
    .filter((entry) => !existingItemMap.has(entry.serviceId))
    .map((entry) => entry.serviceId);

  let newServicesMap = new Map();
  if (newServiceIds.length > 0) {
    const activeNewServices = await Service.find({
      _id: { $in: newServiceIds },
      isActive: true,
      isDeleted: false,
    }).lean();

    if (activeNewServices.length !== newServiceIds.length) {
      throw new AppError(
        'One or more newly added services are inactive, deleted, or unavailable',
        400,
        'UNAVAILABLE_SERVICE'
      );
    }
    newServicesMap = new Map(activeNewServices.map((s) => [s._id.toString(), s]));
  }

  let newSubtotal = 0;
  const newItemsSnapshot = mergedItems.map(({ serviceId, quantity }) => {
    const existing = existingItemMap.get(serviceId);
    if (existing) {
      const lineTotal = existing.pricePerPiece * quantity;
      newSubtotal += lineTotal;
      return {
        serviceId: existing.serviceId,
        itemName: existing.itemName,
        serviceType: existing.serviceType,
        category: existing.category,
        pricePerPiece: existing.pricePerPiece,
        quantity,
        lineTotal,
      };
    }

    const srv = newServicesMap.get(serviceId);
    const lineTotal = srv.pricePerPiece * quantity;
    newSubtotal += lineTotal;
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

  const discount = payload.discount ?? 0;
  if (discount > newSubtotal) {
    throw new AppError(
      `Discount (Rs. ${discount}) cannot exceed subtotal (Rs. ${newSubtotal})`,
      400,
      'INVALID_DISCOUNT'
    );
  }

  const newTotal = newSubtotal - discount + order.deliveryCharge;
  const now = new Date();

  const billEditEntry = {
    oldItems: order.items.map((item) => item.toObject()),
    newItems: newItemsSnapshot,
    oldTotal: order.totalAmount,
    newTotal,
    oldDiscount: order.discount || 0,
    newDiscount: discount,
    reason: payload.reason.trim(),
    editedBy: adminId,
    editedAt: now,
  };

  const setFields = {
    items: newItemsSnapshot,
    subtotal: newSubtotal,
    discount,
    totalAmount: newTotal,
  };

  if (payload.adminNotes !== undefined) {
    setFields.adminNotes = payload.adminNotes;
  }

  const updated = await populateAdminOrderQuery(
    Order.findOneAndUpdate(
      {
        _id: orderId,
        version: payload.version,
        status: { $in: BILL_EDITABLE_STATUSES },
      },
      {
        $set: setFields,
        $inc: { version: 1 },
        $push: { billEdits: billEditEntry },
      },
      { new: true }
    )
  );

  if (!updated) {
    throw new AppError(
      'This order was modified concurrently. Please refresh and try again.',
      409,
      'VERSION_CONFLICT'
    );
  }

  return {
    order: updated.toJSON(),
    allowedNextStatuses: ALLOWED_STATUS_TRANSITIONS[updated.status] || [],
    canEditBill: BILL_EDITABLE_STATUSES.includes(updated.status),
  };
}

export async function updateAdminOrderPayment(orderId, payload) {
  const order = await Order.findById(orderId);
  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  if (order.status === 'cancelled') {
    throw new AppError(
      'Cannot change payment status of a cancelled order',
      400,
      'ORDER_IMMUTABLE'
    );
  }

  const filter = { _id: orderId, status: { $ne: 'cancelled' } };
  if (payload.version !== undefined) {
    filter.version = payload.version;
  }

  const updated = await populateAdminOrderQuery(
    Order.findOneAndUpdate(
      filter,
      {
        $set: { paymentStatus: payload.paymentStatus },
        $inc: { version: 1 },
      },
      { new: true }
    )
  );

  if (!updated) {
    throw new AppError(
      'This order was modified concurrently. Please refresh and try again.',
      409,
      'VERSION_CONFLICT'
    );
  }

  return {
    order: updated.toJSON(),
    allowedNextStatuses: ALLOWED_STATUS_TRANSITIONS[updated.status] || [],
    canEditBill: BILL_EDITABLE_STATUSES.includes(updated.status),
  };
}

export async function assignRiderToOrder(orderId, { leg, riderId }) {
  const order = await Order.findById(orderId);
  if (!order) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }

  const requiredStatus = leg === 'pickup' ? 'confirmed' : 'ready';
  if (order.status !== requiredStatus) {
    throw new AppError(
      `${leg === 'pickup' ? 'Pickup' : 'Delivery'} rider can only be assigned when order status is "${requiredStatus}"`,
      400,
      'INVALID_ASSIGNMENT_STATUS'
    );
  }

  if (riderId !== null) {
    const rider = await User.findOne({ _id: riderId, role: USER_ROLES.RIDER });
    if (!rider) {
      throw new AppError('Rider not found', 404, 'RIDER_NOT_FOUND');
    }
    if (!rider.isActive) {
      throw new AppError(
        'Cannot assign a deactivated rider to an order',
        400,
        'INACTIVE_RIDER'
      );
    }
  }

  const fieldToUpdate = leg === 'pickup' ? 'pickupRiderId' : 'deliveryRiderId';

  const updated = await populateAdminOrderQuery(
    Order.findOneAndUpdate(
      { _id: orderId, status: requiredStatus },
      {
        $set: { [fieldToUpdate]: riderId },
        $inc: { version: 1 },
      },
      { new: true }
    )
  );

  if (!updated) {
    throw new AppError(
      'Order status changed concurrently. Please refresh and try again.',
      409,
      'VERSION_CONFLICT'
    );
  }

  return {
    order: updated.toJSON(),
    allowedNextStatuses: ALLOWED_STATUS_TRANSITIONS[updated.status] || [],
    canEditBill: BILL_EDITABLE_STATUSES.includes(updated.status),
  };
}

export async function getRiderCashSummary({ range = 'today', date }, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const match = {
    status: 'delivered',
    deliveryRiderId: { $ne: null },
  };

  let labelDate = null;
  if (date) {
    labelDate = date;
    const nextDay = addDaysToDateString(date, 1);
    match.deliveredAt = {
      $gte: new Date(`${date}T00:00:00.000+05:00`),
      $lt: new Date(`${nextDay}T00:00:00.000+05:00`),
    };
  } else if (range === 'today') {
    const { todayStr, startOfToday, startOfTomorrow } = getKarachiTodayRange(now);
    labelDate = todayStr;
    match.deliveredAt = { $gte: startOfToday, $lt: startOfTomorrow };
  }

  const rows = await Order.aggregate([
    { $match: match },
    {
      $group: {
        _id: '$deliveryRiderId',
        deliveredOrdersCount: { $sum: 1 },
        totalCashCollected: { $sum: '$cashCollected' },
        totalOrderAmount: { $sum: '$totalAmount' },
        paidOrdersCount: {
          $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, 1, 0] },
        },
      },
    },
    {
      $lookup: {
        from: 'users',
        localField: '_id',
        foreignField: '_id',
        as: 'rider',
      },
    },
    { $unwind: { path: '$rider', preserveNullAndEmptyArrays: true } },
    {
      $project: {
        _id: 0,
        riderId: '$_id',
        riderName: { $ifNull: ['$rider.name', 'Unknown Rider'] },
        riderPhone: { $ifNull: ['$rider.phone', ''] },
        isActive: { $ifNull: ['$rider.isActive', false] },
        deliveredOrdersCount: 1,
        totalCashCollected: 1,
        totalOrderAmount: 1,
        paidOrdersCount: 1,
      },
    },
    { $sort: { totalCashCollected: -1, deliveredOrdersCount: -1 } },
  ]);

  const totals = rows.reduce(
    (acc, r) => ({
      totalCashCollected: acc.totalCashCollected + r.totalCashCollected,
      totalOrderAmount: acc.totalOrderAmount + r.totalOrderAmount,
      totalDeliveredOrders: acc.totalDeliveredOrders + r.deliveredOrdersCount,
    }),
    { totalCashCollected: 0, totalOrderAmount: 0, totalDeliveredOrders: 0 }
  );

  return {
    range: date ? 'date' : range,
    date: labelDate,
    riders: rows,
    totals,
  };
}
