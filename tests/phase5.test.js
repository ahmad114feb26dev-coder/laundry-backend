import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.COOKIE_SECURE = 'false';
process.env.COOKIE_SAME_SITE = 'lax';
process.env.BCRYPT_SALT_ROUNDS = '4';
process.env.JWT_ACCESS_SECRET = 'test_access_secret_phase5_9876543210abcdef';
process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_phase5_0123456789fedcba';
process.env.MIN_ORDER_AMOUNT = '200';
process.env.DELIVERY_CHARGE = '100';
process.env.SLOT_MAX_CAPACITY = '10';

const { createApp } = await import('../src/app.js');
const { User, USER_ROLES } = await import('../src/models/User.js');
const { Service } = await import('../src/models/Service.js');
const { Order } = await import('../src/models/Order.js');
const { SlotBooking } = await import('../src/models/SlotBooking.js');
const { Counter } = await import('../src/models/Counter.js');
const { RefreshToken } = await import('../src/models/RefreshToken.js');
const { addDaysToDateString, getKarachiNowParts } = await import('../src/utils/timeSlots.js');

describe('Phase 5: Customer Order Tracking & History API', () => {
  let mongoServer;
  let app;
  let adminToken;
  let customer1Token;
  let customer2Token;
  let shirtService;
  let pantService;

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
      name: 'DHA Admin',
      phone: '+923001234567',
      password: 'Password123',
      role: USER_ROLES.ADMIN,
    });

    const [adminLogin, c1Reg, c2Reg] = await Promise.all([
      request(app)
        .post('/api/auth/login')
        .send({ phone: '+923001234567', password: 'Password123' }),
      request(app)
        .post('/api/auth/register')
        .send({
          name: 'Customer One',
          phone: '+923001112233',
          password: 'Password123',
          address: validAddress,
        }),
      request(app)
        .post('/api/auth/register')
        .send({
          name: 'Customer Two',
          phone: '+923009998877',
          password: 'Password123',
          address: { houseNo: '18-C', street: 'Street 2', phase: 3 },
        }),
    ]);

    adminToken = adminLogin.body.data.accessToken;
    customer1Token = c1Reg.body.data.accessToken;
    customer2Token = c2Reg.body.data.accessToken;

    [shirtService, pantService] = await Service.create([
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
        itemName: 'Pant',
        serviceType: 'ironing',
        category: 'men',
        pricePerPiece: 100,
        isActive: true,
        isDeleted: false,
        createdBy: admin._id,
        updatedBy: admin._id,
      },
    ]);
  });

  it('splits GET /api/orders/my cleanly into type=active and type=past with search, date filter, and counts', async () => {
    const tomorrow = getFuturePickupDate(1);
    const { dateString: today } = getKarachiNowParts();

    const o1 = (
      await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${customer1Token}`)
        .send({
          items: [{ serviceId: shirtService._id.toString(), quantity: 2 }],
          pickupDate: tomorrow,
          timeSlot: '9-12',
          address: validAddress,
          contactPhone: '+923001112233',
        })
    ).body.data.order;

    const o2 = (
      await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${customer1Token}`)
        .send({
          items: [{ serviceId: pantService._id.toString(), quantity: 3 }],
          pickupDate: tomorrow,
          timeSlot: '12-3',
          address: validAddress,
          contactPhone: '+923001112233',
        })
    ).body.data.order;

    // Cancel o1 so o1 is in 'past' and o2 remains in 'active'
    const cancelRes = await request(app)
      .patch(`/api/orders/${o1._id}/cancel`)
      .set('Authorization', `Bearer ${customer1Token}`);
    expect(cancelRes.status).toBe(200);

    const activeList = await request(app)
      .get('/api/orders/my?type=active&page=1&limit=10')
      .set('Authorization', `Bearer ${customer1Token}`);
    expect(activeList.status).toBe(200);
    expect(activeList.body.data.orders).toHaveLength(1);
    expect(activeList.body.data.orders[0]._id).toBe(o2._id);
    expect(activeList.body.data.counts).toEqual({ active: 1, past: 1, all: 2 });

    const pastList = await request(app)
      .get(`/api/orders/my?type=past&search=${o1.orderNumber}&dateFrom=${today}&dateTo=${today}`)
      .set('Authorization', `Bearer ${customer1Token}`);
    expect(pastList.status).toBe(200);
    expect(pastList.body.data.orders).toHaveLength(1);
    expect(pastList.body.data.orders[0]._id).toBe(o1._id);
  });

  it('strips adminNotes and all internal user IDs from customer order responses', async () => {
    const tomorrow = getFuturePickupDate(1);
    const created = (
      await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${customer1Token}`)
        .send({
          items: [{ serviceId: shirtService._id.toString(), quantity: 2 }],
          pickupDate: tomorrow,
          timeSlot: '9-12',
          address: validAddress,
          contactPhone: '+923001112233',
        })
    ).body.data.order;

    // Admin adds internal adminNotes, moves to picked_up, and edits bill
    let adminOrder = (
      await request(app)
        .put(`/api/admin/orders/${created._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          status: 'confirmed',
          note: 'Confirmed for morning route',
          adminNotes: 'SECRET INTERNAL STAFF NOTE',
          version: 1,
        })
    ).body.data.order;

    adminOrder = (
      await request(app)
        .put(`/api/admin/orders/${created._id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'picked_up', version: adminOrder.version })
    ).body.data.order;

    await request(app)
      .put(`/api/admin/orders/${created._id}/bill`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        items: [{ serviceId: shirtService._id.toString(), quantity: 3 }],
        discount: 20,
        reason: 'Found 3 shirts in laundry bag',
        adminNotes: 'ANOTHER INTERNAL NOTE',
        version: adminOrder.version,
      });

    // Customer fetches order details -> sees updated bill & reason, NEVER sees adminNotes or internal IDs
    const customerRes = await request(app)
      .get(`/api/orders/${created._id}`)
      .set('Authorization', `Bearer ${customer1Token}`);
    expect(customerRes.status).toBe(200);

    const ord = customerRes.body.data.order;
    expect(ord.adminNotes).toBeUndefined();
    expect(ord.customerId).toBeUndefined();
    expect(ord.riderId).toBeUndefined();
    expect(ord.idempotencyKey).toBeUndefined();
    expect(ord.statusHistory[0].changedBy).toBeUndefined();
    expect(ord.statusHistory[1].note).toBe('Confirmed for morning route');
    expect(ord.billEdits).toHaveLength(1);
    expect(ord.billEdits[0].editedBy).toBeUndefined();
    expect(ord.billEdits[0].reason).toBe('Found 3 shirts in laundry bag');
    expect(ord.billEdits[0].oldTotal).toBe(340);
    expect(ord.billEdits[0].newTotal).toBe(440); // 3*120 - 20 + 100
  });

  it('returns 404 when accessing another customer order and uses current prices on reorder', async () => {
    const tomorrow = getFuturePickupDate(1);
    const oldOrder = (
      await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${customer1Token}`)
        .send({
          items: [
            { serviceId: shirtService._id.toString(), quantity: 2 },
            { serviceId: pantService._id.toString(), quantity: 1 },
          ],
          pickupDate: tomorrow,
          timeSlot: '9-12',
          address: validAddress,
          contactPhone: '+923001112233',
        })
    ).body.data.order;

    expect(oldOrder.totalAmount).toBe(440); // 2*120 + 1*100 + 100 delivery

    // Cross-customer order access returns 404
    const otherRes = await request(app)
      .get(`/api/orders/${oldOrder._id}`)
      .set('Authorization', `Bearer ${customer2Token}`);
    expect(otherRes.status).toBe(404);

    // Admin raises Shirt price 120 -> 200 and hides Pant
    await request(app)
      .put(`/api/admin/services/${shirtService._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        itemName: 'Shirt',
        serviceType: 'wash_and_iron',
        category: 'men',
        pricePerPiece: 200,
      });
    await request(app)
      .patch(`/api/admin/services/${pantService._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false });

    // Reorder skips inactive Pant and places new order with Shirt at CURRENT price (200, not old 120)
    const reorderRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer1Token}`)
      .send({
        items: [{ serviceId: shirtService._id.toString(), quantity: 2 }],
        pickupDate: getFuturePickupDate(2),
        timeSlot: '12-3',
        address: validAddress,
        contactPhone: '+923001112233',
      });
    expect(reorderRes.status).toBe(201);
    expect(reorderRes.body.data.order.items[0].pricePerPiece).toBe(200);
    expect(reorderRes.body.data.order.totalAmount).toBe(500); // 2*200 + 100 delivery

    // Verify { customerId: 1, createdAt: -1 } index exists on orders
    const indexes = await Order.collection.indexes();
    expect(indexes.some((i) => i.key?.customerId === 1 && i.key?.createdAt === -1)).toBe(true);
  });
});
