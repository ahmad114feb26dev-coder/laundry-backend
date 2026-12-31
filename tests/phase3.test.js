import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.COOKIE_SECURE = 'false';
process.env.COOKIE_SAME_SITE = 'lax';
process.env.BCRYPT_SALT_ROUNDS = '4';
process.env.JWT_ACCESS_SECRET = 'test_access_secret_phase3_9876543210abcdef';
process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_phase3_0123456789fedcba';
process.env.MIN_ORDER_AMOUNT = '200';
process.env.DELIVERY_CHARGE = '100';
process.env.SLOT_MAX_CAPACITY = '2';

const { createApp } = await import('../src/app.js');
const { User, USER_ROLES } = await import('../src/models/User.js');
const { Service } = await import('../src/models/Service.js');
const { Order } = await import('../src/models/Order.js');
const { SlotBooking } = await import('../src/models/SlotBooking.js');
const { Counter } = await import('../src/models/Counter.js');
const { RefreshToken } = await import('../src/models/RefreshToken.js');
const { addDaysToDateString, getKarachiNowParts } = await import('../src/utils/timeSlots.js');
const orderService = await import('../src/services/order.service.js');

describe('Phase 3: Customer Order Placement API', () => {
  let mongoServer;
  let app;
  let adminToken;
  let riderToken;
  let customer1Token;
  let customer1Id;
  let customer2Token;
  let shirtService;
  let suitService;
  let inactiveService;
  let deletedService;

  const getFuturePickupDate = (daysAhead = 1) => {
    const { dateString: today } = getKarachiNowParts();
    return addDaysToDateString(today, daysAhead);
  };

  const validAddress = {
    houseNo: '42-B',
    street: 'Street 7, Sector K',
    phase: 2,
    landmark: 'Near Central Park',
  };

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    await Promise.all([
      User.init(),
      Service.init(),
      Order.init(),
      SlotBooking.init(),
      Counter.init(),
      RefreshToken.init(),
    ]);
    app = createApp({ enableLoginRateLimit: false });
  }, 120000);

  afterAll(async () => {
    await mongoose.disconnect();
    if (mongoServer) {
      await mongoServer.stop();
    }
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      Service.deleteMany({}),
      Order.deleteMany({}),
      SlotBooking.deleteMany({}),
      Counter.deleteMany({}),
      RefreshToken.deleteMany({}),
    ]);

    const admin = await User.create({
      name: 'Admin',
      phone: '+923001234567',
      password: 'Password123',
      role: USER_ROLES.ADMIN,
    });

    await User.create({
      name: 'Rider',
      phone: '+923002223344',
      password: 'Password123',
      role: USER_ROLES.RIDER,
    });

    const [adminLogin, riderLogin, c1Reg, c2Reg] = await Promise.all([
      request(app)
        .post('/api/auth/login')
        .send({ phone: '+923001234567', password: 'Password123' }),
      request(app)
        .post('/api/auth/login')
        .send({ phone: '+923002223344', password: 'Password123' }),
      request(app)
        .post('/api/auth/register')
        .send({
          name: 'Customer One',
          phone: '+923001111111',
          password: 'Password123',
          address: validAddress,
        }),
      request(app)
        .post('/api/auth/register')
        .send({
          name: 'Customer Two',
          phone: '+923002222222',
          password: 'Password123',
          address: { houseNo: '99', street: 'Street 1', phase: 4 },
        }),
    ]);

    adminToken = adminLogin.body.data.accessToken;
    riderToken = riderLogin.body.data.accessToken;
    customer1Token = c1Reg.body.data.accessToken;
    customer1Id = c1Reg.body.data.user._id;
    customer2Token = c2Reg.body.data.accessToken;

    [shirtService, suitService, inactiveService, deletedService] = await Service.create([
      {
        itemName: 'Shirt',
        serviceType: 'wash_and_iron',
        category: 'men',
        pricePerPiece: 120,
        isActive: true,
        isDeleted: false,
        createdBy: admin._id,
        updatedBy: admin._id,
      },
      {
        itemName: '2-Piece Suit',
        serviceType: 'dry_clean',
        category: 'men',
        pricePerPiece: 500,
        isActive: true,
        isDeleted: false,
        createdBy: admin._id,
        updatedBy: admin._id,
      },
      {
        itemName: 'Hidden Item',
        serviceType: 'washing',
        category: 'men',
        pricePerPiece: 300,
        isActive: false,
        isDeleted: false,
        createdBy: admin._id,
        updatedBy: admin._id,
      },
      {
        itemName: 'Deleted Item',
        serviceType: 'ironing',
        category: 'women',
        pricePerPiece: 250,
        isActive: false,
        isDeleted: true,
        createdBy: admin._id,
        updatedBy: admin._id,
      },
    ]);
  });

  it('restricts order & time-slot endpoints to customers only (403 for admin/rider)', async () => {
    const tomorrow = getFuturePickupDate(1);

    for (const token of [adminToken, riderToken]) {
      const slotRes = await request(app)
        .get(`/api/time-slots?date=${tomorrow}`)
        .set('Authorization', `Bearer ${token}`);
      expect(slotRes.status).toBe(403);

      const orderRes = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${token}`)
        .send({
          items: [{ serviceId: suitService._id.toString(), quantity: 1 }],
          pickupDate: tomorrow,
          timeSlot: '9-12',
          address: validAddress,
          contactPhone: '+923001111111',
        });
      expect(orderRes.status).toBe(403);
    }
  });

  it('ignores client-tampered prices/totals, merges duplicate items, and preserves bill snapshot when rate changes', async () => {
    const tomorrow = getFuturePickupDate(1);

    // Send duplicate Shirt lines (2 + 1 = 3 => 3 * 120 = 360) plus tampered price/total/status
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .set('Idempotency-Key', 'order-tamper-test-key-001')
      .send({
        items: [
          { serviceId: shirtService._id.toString(), quantity: 2, pricePerPiece: 1, lineTotal: 2 },
          { serviceId: shirtService._id.toString(), quantity: 1, pricePerPiece: 1, lineTotal: 1 },
        ],
        subtotal: 3,
        deliveryCharge: 0,
        totalAmount: 3,
        status: 'delivered',
        paymentStatus: 'paid',
        pickupDate: tomorrow,
        timeSlot: '9-12',
        address: validAddress,
        contactPhone: '+923001111111',
        instructions: 'Light starch please',
      });

    expect(res.status).toBe(201);
    const order = res.body.data.order;
    expect(order.orderNumber).toBe('LD-000001');
    expect(order.items).toHaveLength(1); // Duplicate serviceId merged
    expect(order.items[0].quantity).toBe(3);
    expect(order.items[0].pricePerPiece).toBe(120);
    expect(order.items[0].lineTotal).toBe(360);
    expect(order.subtotal).toBe(360);
    expect(order.deliveryCharge).toBe(100);
    expect(order.totalAmount).toBe(460); // Server calculated (360 + 100), ignored tampered 3
    expect(order.status).toBe('pending');
    expect(order.paymentMethod).toBe('cod');
    expect(order.paymentStatus).toBe('unpaid');
    expect(order.statusHistory).toHaveLength(1);
    const dbOrder = await Order.findById(order._id);
    expect(dbOrder.pickupRiderId).toBeNull();
    expect(dbOrder.deliveryRiderId).toBeNull();

    // Admin updates Shirt price from 120 -> 250
    const priceUpdate = await request(app)
      .put(`/api/admin/services/${shirtService._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        itemName: 'Shirt',
        serviceType: 'wash_and_iron',
        category: 'men',
        pricePerPiece: 250,
      });
    expect(priceUpdate.status).toBe(200);

    // Existing order bill remains completely unchanged
    const fetchedOrder = await request(app)
      .get(`/api/orders/${order._id}`)
      .set('Authorization', `Bearer ${customer1Token}`);
    expect(fetchedOrder.status).toBe(200);
    expect(fetchedOrder.body.data.order.items[0].pricePerPiece).toBe(120);
    expect(fetchedOrder.body.data.order.totalAmount).toBe(460);
  });

  it('prevents duplicate orders on double-click / concurrent requests with the same Idempotency-Key', async () => {
    const tomorrow = getFuturePickupDate(1);
    const payload = {
      items: [{ serviceId: suitService._id.toString(), quantity: 1 }],
      pickupDate: tomorrow,
      timeSlot: '12-3',
      address: validAddress,
      contactPhone: '+923001111111',
    };

    // Simulate simultaneous double-click burst with the same Idempotency-Key
    const [r1, r2, r3] = await Promise.all([
      request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${customer1Token}`)
        .set('Idempotency-Key', 'double-click-key-12345')
        .send(payload),
      request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${customer1Token}`)
        .set('Idempotency-Key', 'double-click-key-12345')
        .send(payload),
      request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${customer1Token}`)
        .set('Idempotency-Key', 'double-click-key-12345')
        .send(payload),
    ]);

    expect([200, 201]).toContain(r1.status);
    expect([200, 201]).toContain(r2.status);
    expect([200, 201]).toContain(r3.status);

    // All responses refer to the single created order
    const ids = new Set([
      r1.body.data.order._id,
      r2.body.data.order._id,
      r3.body.data.order._id,
    ]);
    expect(ids.size).toBe(1);

    const dbCount = await Order.countDocuments();
    expect(dbCount).toBe(1);

    // Slot booked count is strictly 1 (not 3!)
    const slotDoc = await SlotBooking.findOne({ date: tomorrow, timeSlot: '12-3' });
    expect(slotDoc.bookedCount).toBe(1);
  });

  it('enforces atomic slot capacity (no overbooking under concurrency) and frees slot on cancel', async () => {
    const tomorrow = getFuturePickupDate(2);
    const basePayload = {
      items: [{ serviceId: suitService._id.toString(), quantity: 1 }],
      pickupDate: tomorrow,
      timeSlot: '3-6',
      address: validAddress,
      contactPhone: '+923001111111',
    };

    // SLOT_MAX_CAPACITY is 2 — fire 5 concurrent distinct orders for the exact same slot!
    const responses = await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        request(app)
          .post('/api/orders')
          .set('Authorization', `Bearer ${customer1Token}`)
          .set('Idempotency-Key', `capacity-test-key-00${n}`)
          .send(basePayload)
      )
    );

    const succeeded = responses.filter((r) => r.status === 201);
    const rejectedFull = responses.filter((r) => r.status === 409 && r.body.code === 'SLOT_FULL');

    expect(succeeded).toHaveLength(2);
    expect(rejectedFull).toHaveLength(3);

    // Verify GET /api/time-slots shows slot full
    const slotsBeforeCancel = await request(app)
      .get(`/api/time-slots?date=${tomorrow}`)
      .set('Authorization', `Bearer ${customer1Token}`);
    const slot3to6 = slotsBeforeCancel.body.data.slots.find((s) => s.id === '3-6');
    expect(slot3to6.bookedCount).toBe(2);
    expect(slot3to6.remainingCapacity).toBe(0);
    expect(slot3to6.isFull).toBe(true);
    expect(slot3to6.available).toBe(false);

    // Cancel one pending order -> slot frees up immediately
    const orderToCancelId = succeeded[0].body.data.order._id;
    const cancelRes = await request(app)
      .patch(`/api/orders/${orderToCancelId}/cancel`)
      .set('Authorization', `Bearer ${customer1Token}`);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.order.status).toBe('cancelled');
    expect(cancelRes.body.data.order.statusHistory).toHaveLength(2);

    // Now a new order can book that freed slot!
    const rebookRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .set('Idempotency-Key', 'rebook-after-cancel-001')
      .send(basePayload);
    expect(rebookRes.status).toBe(201);

    // Non-pending order cannot be cancelled
    const confirmedOrderId = succeeded[1].body.data.order._id;
    await Order.updateOne({ _id: confirmedOrderId }, { $set: { status: 'confirmed' } });
    const cancelConfirmed = await request(app)
      .patch(`/api/orders/${confirmedOrderId}/cancel`)
      .set('Authorization', `Bearer ${customer1Token}`);
    expect(cancelConfirmed.status).toBe(400);
  });

  it('rejects past dates, dates beyond 7 days, and past time slots in Asia/Karachi timezone', async () => {
    const yesterday = getFuturePickupDate(-1);
    const eightDaysAhead = getFuturePickupDate(8);

    const pastDateRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({
        items: [{ serviceId: suitService._id.toString(), quantity: 1 }],
        pickupDate: yesterday,
        timeSlot: '9-12',
        address: validAddress,
        contactPhone: '+923001111111',
      });
    expect(pastDateRes.status).toBe(400);

    const farDateRes = await request(app)
      .get(`/api/time-slots?date=${eightDaysAhead}`)
      .set('Authorization', `Bearer ${customer1Token}`);
    expect(farDateRes.status).toBe(400);

    // Deterministic Asia/Karachi check: 2026-12-30 at 13:30 PKT (08:30 UTC) -> 9-12 & 12-3 are past, 3-6 is available
    const karachi1330 = new Date('2026-12-30T08:30:00.000Z');
    const slotsAt1330 = await orderService.getAvailableTimeSlots('2026-12-30', { now: karachi1330 });
    expect(slotsAt1330.slots.find((s) => s.id === '9-12').isPast).toBe(true);
    expect(slotsAt1330.slots.find((s) => s.id === '12-3').isPast).toBe(true);
    expect(slotsAt1330.slots.find((s) => s.id === '3-6').isPast).toBe(false);
    expect(slotsAt1330.slots.find((s) => s.id === '3-6').available).toBe(true);

    // Attempting to place an order in a passed slot throws 400 PAST_TIME_SLOT
    await expect(
      orderService.createCustomerOrder(
        customer1Id,
        {
          items: [{ serviceId: suitService._id.toString(), quantity: 1 }],
          pickupDate: '2026-12-30',
          timeSlot: '9-12',
          address: validAddress,
          contactPhone: '+923001111111',
          instructions: '',
        },
        'past-slot-test-key-001',
        { now: karachi1330 }
      )
    ).rejects.toMatchObject({ statusCode: 400, code: 'PAST_TIME_SLOT' });
  });

  it('rejects inactive/deleted services, invalid quantities, and subtotals below minimum order', async () => {
    const tomorrow = getFuturePickupDate(1);

    // Inactive service
    const inactiveRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({
        items: [{ serviceId: inactiveService._id.toString(), quantity: 1 }],
        pickupDate: tomorrow,
        timeSlot: '9-12',
        address: validAddress,
        contactPhone: '+923001111111',
      });
    expect(inactiveRes.status).toBe(400);

    // Soft-deleted service
    const deletedRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({
        items: [{ serviceId: deletedService._id.toString(), quantity: 1 }],
        pickupDate: tomorrow,
        timeSlot: '9-12',
        address: validAddress,
        contactPhone: '+923001111111',
      });
    expect(deletedRes.status).toBe(400);

    // Below minimum order (1 Shirt = 120 < MIN_ORDER_AMOUNT 200)
    const belowMinRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({
        items: [{ serviceId: shirtService._id.toString(), quantity: 1 }],
        pickupDate: tomorrow,
        timeSlot: '9-12',
        address: validAddress,
        contactPhone: '+923001111111',
      });
    expect(belowMinRes.status).toBe(400);
    expect(belowMinRes.body.code).toBe('BELOW_MINIMUM_ORDER');

    // Merged quantity > 100 rejected
    const overQtyRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({
        items: [
          { serviceId: shirtService._id.toString(), quantity: 60 },
          { serviceId: shirtService._id.toString(), quantity: 50 },
        ],
        pickupDate: tomorrow,
        timeSlot: '9-12',
        address: validAddress,
        contactPhone: '+923001111111',
      });
    expect(overQtyRes.status).toBe(400);
  });

  it('prevents customers from viewing or cancelling another customer order (404) and supports /my filtering', async () => {
    const tomorrow = getFuturePickupDate(1);
    const created = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({
        items: [{ serviceId: suitService._id.toString(), quantity: 1 }],
        pickupDate: tomorrow,
        timeSlot: '9-12',
        address: validAddress,
        contactPhone: '+923001111111',
      });
    expect(created.status).toBe(201);
    const orderId = created.body.data.order._id;

    // Customer 2 tries to view Customer 1's order -> 404
    const viewOther = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${customer2Token}`);
    expect(viewOther.status).toBe(404);

    // Customer 2 tries to cancel Customer 1's order -> 404
    const cancelOther = await request(app)
      .patch(`/api/orders/${orderId}/cancel`)
      .set('Authorization', `Bearer ${customer2Token}`);
    expect(cancelOther.status).toBe(404);

    // Customer 1 sees own order in /api/orders/my with status filter & pagination
    const myPending = await request(app)
      .get('/api/orders/my?status=pending&page=1&limit=5')
      .set('Authorization', `Bearer ${customer1Token}`);
    expect(myPending.status).toBe(200);
    expect(myPending.body.data.orders).toHaveLength(1);
    expect(myPending.body.data.orders[0]._id).toBe(orderId);

    // Customer 2 sees 0 orders in /api/orders/my
    const c2Orders = await request(app)
      .get('/api/orders/my')
      .set('Authorization', `Bearer ${customer2Token}`);
    expect(c2Orders.status).toBe(200);
    expect(c2Orders.body.data.orders).toHaveLength(0);
  });
});
