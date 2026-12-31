import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.COOKIE_SECURE = 'false';
process.env.COOKIE_SAME_SITE = 'lax';
process.env.BCRYPT_SALT_ROUNDS = '4';
process.env.JWT_ACCESS_SECRET = 'test_access_secret_phase4_9876543210abcdef';
process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_phase4_0123456789fedcba';
process.env.MIN_ORDER_AMOUNT = '200';
process.env.DELIVERY_CHARGE = '100';
process.env.SLOT_MAX_CAPACITY = '1';

const { createApp } = await import('../src/app.js');
const { User, USER_ROLES } = await import('../src/models/User.js');
const { Service } = await import('../src/models/Service.js');
const { Order } = await import('../src/models/Order.js');
const { SlotBooking } = await import('../src/models/SlotBooking.js');
const { Counter } = await import('../src/models/Counter.js');
const { RefreshToken } = await import('../src/models/RefreshToken.js');
const { addDaysToDateString, getKarachiNowParts } = await import('../src/utils/timeSlots.js');

describe('Phase 4: Admin Order Management API', () => {
  let mongoServer;
  let app;
  let adminToken;
  let customerToken;
  let riderToken;
  let shirtService;
  let jacketService;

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

  async function placeSampleOrder(pickupDate = getFuturePickupDate(1), timeSlot = '9-12') {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        items: [{ serviceId: shirtService._id.toString(), quantity: 3 }],
        pickupDate,
        timeSlot,
        address: validAddress,
        contactPhone: '+923001112233',
      });
    expect(res.status).toBe(201);
    return res.body.data.order;
  }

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
      name: 'DHA Admin',
      phone: '+923001234567',
      password: 'Password123',
      role: USER_ROLES.ADMIN,
    });

    await User.create({
      name: 'Bilal Rider',
      phone: '+923002223344',
      password: 'Password123',
      role: USER_ROLES.RIDER,
    });

    const [adminLogin, riderLogin, customerReg] = await Promise.all([
      request(app)
        .post('/api/auth/login')
        .send({ phone: '+923001234567', password: 'Password123' }),
      request(app)
        .post('/api/auth/login')
        .send({ phone: '+923002223344', password: 'Password123' }),
      request(app)
        .post('/api/auth/register')
        .send({
          name: 'Ali Customer',
          phone: '+923001112233',
          password: 'Password123',
          address: validAddress,
        }),
    ]);

    adminToken = adminLogin.body.data.accessToken;
    riderToken = riderLogin.body.data.accessToken;
    customerToken = customerReg.body.data.accessToken;

    [shirtService, jacketService] = await Service.create([
      {
        itemName: 'Shirt',
        serviceType: 'wash_and_iron',
        category: 'men',
        pricePerPiece: 100,
        isActive: true,
        isDeleted: false,
        createdBy: admin._id,
        updatedBy: admin._id,
      },
      {
        itemName: 'Winter Jacket',
        serviceType: 'dry_clean',
        category: 'men',
        pricePerPiece: 400,
        isActive: true,
        isDeleted: false,
        createdBy: admin._id,
        updatedBy: admin._id,
      },
    ]);
  });

  it('blocks customer and rider with 403 on all admin order APIs', async () => {
    const order = await placeSampleOrder();

    for (const token of [customerToken, riderToken]) {
      expect(
        (await request(app).get('/api/admin/orders/stats').set('Authorization', `Bearer ${token}`))
          .status
      ).toBe(403);
      expect(
        (await request(app).get('/api/admin/orders').set('Authorization', `Bearer ${token}`)).status
      ).toBe(403);
      expect(
        (
          await request(app)
            .get(`/api/admin/orders/${order._id}`)
            .set('Authorization', `Bearer ${token}`)
        ).status
      ).toBe(403);
      expect(
        (
          await request(app)
            .put(`/api/admin/orders/${order._id}/status`)
            .set('Authorization', `Bearer ${token}`)
            .send({ status: 'confirmed', version: 1 })
        ).status
      ).toBe(403);
      expect(
        (
          await request(app)
            .put(`/api/admin/orders/${order._id}/bill`)
            .set('Authorization', `Bearer ${token}`)
            .send({
              items: [{ serviceId: shirtService._id.toString(), quantity: 2 }],
              discount: 0,
              reason: 'Unauthorized edit',
              version: 1,
            })
        ).status
      ).toBe(403);
      expect(
        (
          await request(app)
            .patch(`/api/admin/orders/${order._id}/payment`)
            .set('Authorization', `Bearer ${token}`)
            .send({ paymentStatus: 'paid' })
        ).status
      ).toBe(403);
    }
  });

  it('enforces strict sequential status flow (cannot jump pending -> delivered) and blocks editing delivered orders', async () => {
    let order = await placeSampleOrder();

    // Direct jump pending -> delivered must fail (400)
    const jumpToDelivered = await request(app)
      .put(`/api/admin/orders/${order._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'delivered', version: order.version });
    expect(jumpToDelivered.status).toBe(400);
    expect(jumpToDelivered.body.code).toBe('INVALID_STATUS_TRANSITION');

    // Step sequentially through the complete lifecycle
    const steps = ['confirmed', 'picked_up', 'processing', 'ready', 'out_for_delivery', 'delivered'];
    for (const nextStatus of steps) {
      const res = await request(app)
        .put(`/api/admin/orders/${order._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: nextStatus, note: `Moved to ${nextStatus}`, version: order.version });
      expect(res.status).toBe(200);
      order = res.body.data.order;
      expect(order.status).toBe(nextStatus);
    }

    expect(order.deliveredAt).toBeTruthy();
    expect(order.statusHistory).toHaveLength(7); // pending + 6 transitions
    expect(order.statusHistory[6].note).toBe('Moved to delivered');

    // Delivered order cannot change status or edit bill
    const editDeliveredStatus = await request(app)
      .put(`/api/admin/orders/${order._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'cancelled', note: 'Too late', version: order.version });
    expect(editDeliveredStatus.status).toBe(400);

    const editDeliveredBill = await request(app)
      .put(`/api/admin/orders/${order._id}/bill`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        items: [{ serviceId: shirtService._id.toString(), quantity: 2 }],
        discount: 0,
        reason: 'Trying to edit delivered order',
        version: order.version,
      });
    expect(editDeliveredBill.status).toBe(400);

    // Stats reflect today's delivered revenue
    const statsRes = await request(app)
      .get('/api/admin/orders/stats')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(statsRes.status).toBe(200);
    expect(statsRes.body.data.todayOrders).toBe(1);
    expect(statsRes.body.data.todayDeliveredCount).toBe(1);
    expect(statsRes.body.data.todayDeliveredRevenue).toBe(order.totalAmount);
  });

  it('returns 409 Conflict when two admins concurrently edit the same order version', async () => {
    const order = await placeSampleOrder();
    const staleVersion = order.version; // 1

    const [res1, res2] = await Promise.all([
      request(app)
        .put(`/api/admin/orders/${order._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'confirmed', note: 'Admin A', version: staleVersion }),
      request(app)
        .put(`/api/admin/orders/${order._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'confirmed', note: 'Admin B', version: staleVersion }),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([200, 409]);

    // Move to picked_up and verify concurrent bill edits also yield one 200 and one 409
    const picked = await request(app)
      .put(`/api/admin/orders/${order._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'picked_up', version: 2 });
    expect(picked.status).toBe(200);

    const [bill1, bill2] = await Promise.all([
      request(app)
        .put(`/api/admin/orders/${order._id}/bill`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          items: [{ serviceId: shirtService._id.toString(), quantity: 4 }],
          discount: 0,
          reason: 'Admin A count',
          version: 3,
        }),
      request(app)
        .put(`/api/admin/orders/${order._id}/bill`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          items: [{ serviceId: shirtService._id.toString(), quantity: 5 }],
          discount: 0,
          reason: 'Admin B count',
          version: 3,
        }),
    ]);

    expect([bill1.status, bill2.status].sort()).toEqual([200, 409]);
  });

  it('enforces bill edit rules (picked_up/processing only, keeps old item prices, uses current price for new items, validates discount & saves history)', async () => {
    let order = await placeSampleOrder(); // 3 Shirts @ 100 = 300 + 100 delivery = 400

    // Bill edit in pending must fail (400)
    const editInPending = await request(app)
      .put(`/api/admin/orders/${order._id}/bill`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        items: [{ serviceId: shirtService._id.toString(), quantity: 4 }],
        discount: 0,
        reason: 'Too early',
        version: order.version,
      });
    expect(editInPending.status).toBe(400);

    // Move pending -> confirmed -> picked_up
    order = (
      await request(app)
        .put(`/api/admin/orders/${order._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'confirmed', version: order.version })
    ).body.data.order;

    order = (
      await request(app)
        .put(`/api/admin/orders/${order._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'picked_up', version: order.version })
    ).body.data.order;

    // Now Admin updates catalog prices: Shirt 100 -> 180, Jacket 400 -> 550
    await Service.updateOne({ _id: shirtService._id }, { $set: { pricePerPiece: 180 } });
    await Service.updateOne({ _id: jacketService._id }, { $set: { pricePerPiece: 550 } });

    // Discount > subtotal rejected (400)
    const overDiscount = await request(app)
      .put(`/api/admin/orders/${order._id}/bill`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        items: [{ serviceId: shirtService._id.toString(), quantity: 2 }], // 2 * 100 = 200
        discount: 250,
        reason: 'Invalid discount',
        version: order.version,
      });
    expect(overDiscount.status).toBe(400);

    // Valid bill edit: 4 Shirts (MUST keep old price 100 => 400) + 1 NEW Jacket (MUST use current price 550) - 50 discount + 100 delivery = 1000
    const billRes = await request(app)
      .put(`/api/admin/orders/${order._id}/bill`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        items: [
          { serviceId: shirtService._id.toString(), quantity: 4 },
          { serviceId: jacketService._id.toString(), quantity: 1 },
        ],
        discount: 50,
        reason: 'Customer added 1 extra shirt and 1 winter jacket at pickup',
        version: order.version,
      });

    expect(billRes.status).toBe(200);
    const updated = billRes.body.data.order;
    const shirtLine = updated.items.find((i) => i.serviceId === shirtService._id.toString());
    const jacketLine = updated.items.find((i) => i.serviceId === jacketService._id.toString());

    expect(shirtLine.pricePerPiece).toBe(100); // Preserved old rate!
    expect(shirtLine.lineTotal).toBe(400);
    expect(jacketLine.pricePerPiece).toBe(550); // Used new current rate!
    expect(jacketLine.lineTotal).toBe(550);
    expect(updated.subtotal).toBe(950);
    expect(updated.discount).toBe(50);
    expect(updated.deliveryCharge).toBe(100);
    expect(updated.totalAmount).toBe(1000);
    expect(updated.billEdits).toHaveLength(1);
    expect(updated.billEdits[0].oldTotal).toBe(400);
    expect(updated.billEdits[0].newTotal).toBe(1000);
    expect(updated.billEdits[0].reason).toContain('extra shirt');

    // Customer sees updated bill & reason on their Order Details endpoint
    const customerView = await request(app)
      .get(`/api/orders/${order._id}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(customerView.status).toBe(200);
    expect(customerView.body.data.order.totalAmount).toBe(1000);
    expect(customerView.body.data.order.discount).toBe(50);
    expect(customerView.body.data.order.billEdits).toHaveLength(1);
    expect(customerView.body.data.order.billEdits[0].reason).toContain('extra shirt');
  });

  it('requires reason on admin cancel, frees slot capacity, blocks edits on cancelled order, and supports search/tabs/payment', async () => {
    const pickupDate = getFuturePickupDate(2);
    let order = await placeSampleOrder(pickupDate, '12-3'); // SLOT_MAX_CAPACITY is 1

    // Confirm order first (cancel is allowed from pending OR confirmed)
    order = (
      await request(app)
        .put(`/api/admin/orders/${order._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'confirmed', version: order.version })
    ).body.data.order;

    // Slot is full right now -> second booking fails with 409
    const fullCheck = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        items: [{ serviceId: shirtService._id.toString(), quantity: 3 }],
        pickupDate,
        timeSlot: '12-3',
        address: validAddress,
        contactPhone: '+923001112233',
      });
    expect(fullCheck.status).toBe(409);

    // Cancel without reason fails (400)
    const cancelNoReason = await request(app)
      .put(`/api/admin/orders/${order._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'cancelled', note: '', version: order.version });
    expect(cancelNoReason.status).toBe(400);

    // Cancel with reason succeeds and frees slot
    const cancelOk = await request(app)
      .put(`/api/admin/orders/${order._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'cancelled',
        note: 'Customer unreachable on phone',
        version: order.version,
      });
    expect(cancelOk.status).toBe(200);
    expect(cancelOk.body.data.order.status).toBe('cancelled');

    // Cancelled order cannot be edited or have payment changed
    const payCancelled = await request(app)
      .patch(`/api/admin/orders/${order._id}/payment`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ paymentStatus: 'paid' });
    expect(payCancelled.status).toBe(400);

    // Freed slot can now be booked again!
    const rebooked = await placeSampleOrder(pickupDate, '12-3');
    expect(rebooked.orderNumber).toBe('LD-000002');

    // Payment toggle on active order succeeds
    const markPaid = await request(app)
      .patch(`/api/admin/orders/${rebooked._id}/payment`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ paymentStatus: 'paid', version: rebooked.version });
    expect(markPaid.status).toBe(200);
    expect(markPaid.body.data.order.paymentStatus).toBe('paid');

    // Admin list search by customer name, tab filter & date range
    const searchRes = await request(app)
      .get(`/api/admin/orders?tab=pending&search=Ali&dateFrom=${pickupDate}&dateTo=${pickupDate}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data.orders).toHaveLength(1);
    expect(searchRes.body.data.orders[0]._id).toBe(rebooked._id);
    expect(searchRes.body.data.tabCounts.cancelled).toBe(1);
    expect(searchRes.body.data.tabCounts.pending).toBe(1);

    // Verify Phase 4 indexes exist on orders collection
    const indexes = await Order.collection.indexes();
    expect(indexes.some((i) => i.key?.status === 1 && i.key?.createdAt === -1)).toBe(true);
    expect(indexes.some((i) => i.key?.pickupDate === 1)).toBe(true);
    expect(indexes.some((i) => i.key?.orderNumber === 1 && i.unique === true)).toBe(true);
  });
});
