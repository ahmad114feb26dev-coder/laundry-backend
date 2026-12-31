import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.COOKIE_SECURE = 'false';
process.env.COOKIE_SAME_SITE = 'lax';
process.env.BCRYPT_SALT_ROUNDS = '4';
process.env.JWT_ACCESS_SECRET = 'test_access_secret_phase6_9876543210abcdef';
process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_phase6_0123456789fedcba';
process.env.MIN_ORDER_AMOUNT = '200';
process.env.DELIVERY_CHARGE = '100';
process.env.SLOT_MAX_CAPACITY = '10';
process.env.ENABLE_RIDER_MODULE = 'true';

const { createApp } = await import('../src/app.js');
const { User, USER_ROLES } = await import('../src/models/User.js');
const { Service } = await import('../src/models/Service.js');
const { Order } = await import('../src/models/Order.js');
const { SlotBooking } = await import('../src/models/SlotBooking.js');
const { Counter } = await import('../src/models/Counter.js');
const { RefreshToken } = await import('../src/models/RefreshToken.js');
const { addDaysToDateString, getKarachiNowParts } = await import('../src/utils/timeSlots.js');

describe('Phase 6: Rider / Delivery Module API', () => {
  let mongoServer;
  let app;
  let adminToken;
  let customerToken;
  let rider1;
  let rider1Token;
  let rider2;
  let rider2Token;
  let inactiveRider;
  let shirtService;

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

  async function placeConfirmedOrder() {
    const created = (
      await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          items: [{ serviceId: shirtService._id.toString(), quantity: 3 }],
          pickupDate: getFuturePickupDate(1),
          timeSlot: '9-12',
          address: validAddress,
          contactPhone: '+923001112233',
        })
    ).body.data.order;

    const confirmed = (
      await request(app)
        .put(`/api/admin/orders/${created._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'confirmed', version: created.version })
    ).body.data.order;

    return confirmed;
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
    app = createApp({ enableLoginRateLimit: false, enableRiderModule: true });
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

    [rider1, rider2, inactiveRider] = await User.create([
      {
        name: 'Bilal Rider 1',
        phone: '+923002221111',
        password: 'Password123',
        role: USER_ROLES.RIDER,
        isActive: true,
      },
      {
        name: 'Usman Rider 2',
        phone: '+923002222222',
        password: 'Password123',
        role: USER_ROLES.RIDER,
        isActive: true,
      },
      {
        name: 'Inactive Rider',
        phone: '+923002223333',
        password: 'Password123',
        role: USER_ROLES.RIDER,
        isActive: false,
      },
    ]);

    const [adminLogin, r1Login, r2Login, cReg] = await Promise.all([
      request(app)
        .post('/api/auth/login')
        .send({ phone: '+923001234567', password: 'Password123' }),
      request(app)
        .post('/api/auth/login')
        .send({ phone: '+923002221111', password: 'Password123' }),
      request(app)
        .post('/api/auth/login')
        .send({ phone: '+923002222222', password: 'Password123' }),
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
    rider1Token = r1Login.body.data.accessToken;
    rider2Token = r2Login.body.data.accessToken;
    customerToken = cReg.body.data.accessToken;

    shirtService = await Service.create({
      itemName: 'Shirt',
      serviceType: 'wash_and_iron',
      category: 'men',
      pricePerPiece: 100,
      isActive: true,
      isDeleted: false,
      createdBy: admin._id,
      updatedBy: admin._id,
    });
  });

  it('rejects assigning deactivated rider, enforces leg statuses, supports reassignment & unassigned filter', async () => {
    const order = await placeConfirmedOrder();

    // Unassigned filter finds confirmed order without pickupRiderId
    const unassignedBefore = await request(app)
      .get('/api/admin/orders?assignment=unassigned')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(unassignedBefore.status).toBe(200);
    expect(unassignedBefore.body.data.orders).toHaveLength(1);
    expect(unassignedBefore.body.data.unassignedCount).toBe(1);

    // Deactivated rider cannot be assigned (400 INACTIVE_RIDER)
    const assignInactive = await request(app)
      .put(`/api/admin/orders/${order._id}/assign-rider`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ leg: 'pickup', riderId: inactiveRider._id.toString() });
    expect(assignInactive.status).toBe(400);
    expect(assignInactive.body.code).toBe('INACTIVE_RIDER');

    // Delivery rider cannot be assigned while status is confirmed (must be ready)
    const assignDeliveryEarly = await request(app)
      .put(`/api/admin/orders/${order._id}/assign-rider`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ leg: 'delivery', riderId: rider1._id.toString() });
    expect(assignDeliveryEarly.status).toBe(400);

    // Assign Rider 1 to pickup -> appears in Rider 1's pickup tasks with phone visible
    const assignR1 = await request(app)
      .put(`/api/admin/orders/${order._id}/assign-rider`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ leg: 'pickup', riderId: rider1._id.toString() });
    expect(assignR1.status).toBe(200);

    const r1Tasks = await request(app)
      .get('/api/rider/tasks?type=pickup')
      .set('Authorization', `Bearer ${rider1Token}`);
    expect(r1Tasks.status).toBe(200);
    expect(r1Tasks.body.data.tasks).toHaveLength(1);
    expect(r1Tasks.body.data.tasks[0].contactPhone).toBe('+923001112233');

    // Unassigned filter is now 0
    const unassignedAfter = await request(app)
      .get('/api/admin/orders?assignment=unassigned')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(unassignedAfter.body.data.orders).toHaveLength(0);

    // Reassign pickup from Rider 1 -> Rider 2 -> immediately disappears from Rider 1's list!
    const reassignR2 = await request(app)
      .put(`/api/admin/orders/${order._id}/assign-rider`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ leg: 'pickup', riderId: rider2._id.toString() });
    expect(reassignR2.status).toBe(200);

    const r1TasksAfter = await request(app)
      .get('/api/rider/tasks?type=pickup')
      .set('Authorization', `Bearer ${rider1Token}`);
    expect(r1TasksAfter.body.data.tasks).toHaveLength(0);

    const r2TasksAfter = await request(app)
      .get('/api/rider/tasks?type=pickup')
      .set('Authorization', `Bearer ${rider2Token}`);
    expect(r2TasksAfter.body.data.tasks).toHaveLength(1);

    // Rider 1 trying to act on Rider 2's order receives 404
    const r1Hijack = await request(app)
      .patch(`/api/rider/orders/${order._id}/picked-up`)
      .set('Authorization', `Bearer ${rider1Token}`);
    expect(r1Hijack.status).toBe(404);
  });

  it('prevents double-tap duplicate updates, enforces COD amount, hides phone on completed tasks, logs failed attempts, and calculates rider cash summary', async () => {
    const order = await placeConfirmedOrder(); // 3*100 + 100 = 400 PKR

    // Assign Rider 1 for pickup
    await request(app)
      .put(`/api/admin/orders/${order._id}/assign-rider`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ leg: 'pickup', riderId: rider1._id.toString() });

    // Record a failed pickup attempt first
    const failedRes = await request(app)
      .patch(`/api/rider/orders/${order._id}/failed`)
      .set('Authorization', `Bearer ${rider1Token}`)
      .send({ reason: 'Customer not available at home' });
    expect(failedRes.status).toBe(200);
    expect(failedRes.body.data.order.failedAttempts).toHaveLength(1);
    expect(failedRes.body.data.order.failedAttempts[0].leg).toBe('pickup');

    // Double-tap picked-up concurrently -> ONLY ONE succeeds (200), second gets 409, statusHistory has no duplicate!
    const [p1, p2] = await Promise.all([
      request(app)
        .patch(`/api/rider/orders/${order._id}/picked-up`)
        .set('Authorization', `Bearer ${rider1Token}`),
      request(app)
        .patch(`/api/rider/orders/${order._id}/picked-up`)
        .set('Authorization', `Bearer ${rider1Token}`),
    ]);
    expect([p1.status, p2.status].sort()).toEqual([200, 409]);

    const dbAfterPickup = await Order.findById(order._id);
    const pickedUpEntries = dbAfterPickup.statusHistory.filter((h) => h.status === 'picked_up');
    expect(pickedUpEntries).toHaveLength(1);
    expect(dbAfterPickup.pickedUpAt).toBeTruthy();

    // Completed tab for Rider 1 hides customer's phone number!
    const r1Completed = await request(app)
      .get('/api/rider/tasks?type=completed')
      .set('Authorization', `Bearer ${rider1Token}`);
    expect(r1Completed.status).toBe(200);
    expect(r1Completed.body.data.tasks).toHaveLength(1);
    expect(r1Completed.body.data.tasks[0].contactPhone).toBeUndefined();

    // Admin advances picked_up -> processing -> ready and assigns Rider 2 for delivery
    let adminOrder = (
      await request(app)
        .put(`/api/admin/orders/${order._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'processing', version: dbAfterPickup.version })
    ).body.data.order;

    adminOrder = (
      await request(app)
        .put(`/api/admin/orders/${order._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'ready', version: adminOrder.version })
    ).body.data.order;

    await request(app)
      .put(`/api/admin/orders/${order._id}/assign-rider`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ leg: 'delivery', riderId: rider2._id.toString() });

    // Rider 1 cannot start Rider 2's delivery (404)
    expect(
      (
        await request(app)
          .patch(`/api/rider/orders/${order._id}/start-delivery`)
          .set('Authorization', `Bearer ${rider1Token}`)
      ).status
    ).toBe(404);

    // Double-tap start-delivery by Rider 2 -> one 200, one 409
    const [sd1, sd2] = await Promise.all([
      request(app)
        .patch(`/api/rider/orders/${order._id}/start-delivery`)
        .set('Authorization', `Bearer ${rider2Token}`),
      request(app)
        .patch(`/api/rider/orders/${order._id}/start-delivery`)
        .set('Authorization', `Bearer ${rider2Token}`),
    ]);
    expect([sd1.status, sd2.status].sort()).toEqual([200, 409]);

    // Wrong COD amount rejected (400 INVALID_CASH_AMOUNT)
    const wrongCash = await request(app)
      .patch(`/api/rider/orders/${order._id}/delivered`)
      .set('Authorization', `Bearer ${rider2Token}`)
      .send({ cashCollected: 300 });
    expect(wrongCash.status).toBe(400);
    expect(wrongCash.body.code).toBe('INVALID_CASH_AMOUNT');

    // Exact COD amount (400 PKR) with double-tap -> one 200, one 409; paymentStatus becomes paid; phone stripped!
    const [d1, d2] = await Promise.all([
      request(app)
        .patch(`/api/rider/orders/${order._id}/delivered`)
        .set('Authorization', `Bearer ${rider2Token}`)
        .send({ cashCollected: 400 }),
      request(app)
        .patch(`/api/rider/orders/${order._id}/delivered`)
        .set('Authorization', `Bearer ${rider2Token}`)
        .send({ cashCollected: 400 }),
    ]);
    expect([d1.status, d2.status].sort()).toEqual([200, 409]);
    const winnerDelivery = d1.status === 200 ? d1.body.data.order : d2.body.data.order;
    expect(winnerDelivery.status).toBe('delivered');
    expect(winnerDelivery.paymentStatus).toBe('paid');
    expect(winnerDelivery.cashCollected).toBe(400);
    expect(winnerDelivery.contactPhone).toBeUndefined();

    // Admin rider-wise cash summary accurately aggregates Rider 2's 400 PKR
    const cashSummary = await request(app)
      .get('/api/admin/orders/rider-cash-summary?range=today')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(cashSummary.status).toBe(200);
    expect(cashSummary.body.data.riders).toHaveLength(1);
    expect(cashSummary.body.data.riders[0].riderName).toBe('Usman Rider 2');
    expect(cashSummary.body.data.riders[0].totalCashCollected).toBe(400);
    expect(cashSummary.body.data.totals.totalCashCollected).toBe(400);

    // Verify rider indexes exist on orders collection
    const indexes = await Order.collection.indexes();
    expect(indexes.some((i) => i.key?.pickupRiderId === 1 && i.key?.status === 1)).toBe(true);
    expect(indexes.some((i) => i.key?.deliveryRiderId === 1 && i.key?.status === 1)).toBe(true);
  });

  it('disables rider endpoints when ENABLE_RIDER_MODULE is false while admin continues managing orders normally', async () => {
    const disabledApp = createApp({ enableLoginRateLimit: false, enableRiderModule: false });

    const healthRes = await request(disabledApp).get('/api/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.features.riderModuleEnabled).toBe(false);

    // Rider routes & admin rider assignment return 404 RIDER_MODULE_DISABLED
    const riderBlocked = await request(disabledApp)
      .get('/api/rider/tasks')
      .set('Authorization', `Bearer ${rider1Token}`);
    expect(riderBlocked.status).toBe(404);
    expect(riderBlocked.body.code).toBe('RIDER_MODULE_DISABLED');

    const order = await placeConfirmedOrder();

    const assignBlocked = await request(disabledApp)
      .put(`/api/admin/orders/${order._id}/assign-rider`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ leg: 'pickup', riderId: rider1._id.toString() });
    expect(assignBlocked.status).toBe(404);
    expect(assignBlocked.body.code).toBe('RIDER_MODULE_DISABLED');

    // Admin can still manually move order status normally when module is disabled
    const manualPickup = await request(disabledApp)
      .put(`/api/admin/orders/${order._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'picked_up', note: 'Picked up directly by staff', version: order.version });
    expect(manualPickup.status).toBe(200);
    expect(manualPickup.body.data.order.status).toBe('picked_up');
  });
});
