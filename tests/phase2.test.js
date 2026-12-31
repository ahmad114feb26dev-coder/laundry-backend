import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.COOKIE_SECURE = 'false';
process.env.COOKIE_SAME_SITE = 'lax';
process.env.BCRYPT_SALT_ROUNDS = '4';
process.env.JWT_ACCESS_SECRET = 'test_access_secret_phase2_9876543210abcdef';
process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_phase2_0123456789fedcba';

const { createApp } = await import('../src/app.js');
const { User, USER_ROLES } = await import('../src/models/User.js');
const { Service } = await import('../src/models/Service.js');
const { RefreshToken } = await import('../src/models/RefreshToken.js');

describe('Phase 2: Services & Rate List API', () => {
  let mongoServer;
  let app;
  let adminUser;
  let adminToken;
  let customerToken;
  let riderToken;

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    await Promise.all([User.init(), Service.init(), RefreshToken.init()]);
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
      RefreshToken.deleteMany({}),
    ]);

    adminUser = await User.create({
      name: 'Admin User',
      phone: '+923001234567',
      password: 'Password123',
      role: USER_ROLES.ADMIN,
    });

    await User.create({
      name: 'Rider User',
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
          name: 'Customer User',
          phone: '+923009998877',
          password: 'Password123',
          address: { houseNo: '14-A', street: 'Street 3', phase: 1 },
        }),
    ]);

    adminToken = adminLogin.body.data.accessToken;
    riderToken = riderLogin.body.data.accessToken;
    customerToken = customerReg.body.data.accessToken;
  });

  const sampleService = {
    itemName: 'Shirt',
    serviceType: 'ironing',
    category: 'men',
    pricePerPiece: 50,
  };

  it('blocks customer and rider with 403 on all admin service endpoints', async () => {
    const created = await request(app)
      .post('/api/admin/services')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(sampleService);
    expect(created.status).toBe(201);
    const serviceId = created.body.data.service._id;

    for (const token of [customerToken, riderToken]) {
      const listRes = await request(app)
        .get('/api/admin/services')
        .set('Authorization', `Bearer ${token}`);
      expect(listRes.status).toBe(403);

      const postRes = await request(app)
        .post('/api/admin/services')
        .set('Authorization', `Bearer ${token}`)
        .send({ ...sampleService, itemName: 'Pant' });
      expect(postRes.status).toBe(403);

      const putRes = await request(app)
        .put(`/api/admin/services/${serviceId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ ...sampleService, pricePerPiece: 70 });
      expect(putRes.status).toBe(403);

      const statusRes = await request(app)
        .patch(`/api/admin/services/${serviceId}/status`)
        .set('Authorization', `Bearer ${token}`)
        .send({ isActive: false });
      expect(statusRes.status).toBe(403);

      const deleteRes = await request(app)
        .delete(`/api/admin/services/${serviceId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(deleteRes.status).toBe(403);
    }

    // Unauthenticated -> 401
    const unauthRes = await request(app).get('/api/admin/services');
    expect(unauthRes.status).toBe(401);
  });

  it('rejects negative, zero, decimal, and non-numeric prices with 400', async () => {
    const invalidPrices = [-50, 0, 49.5, 0.99, '50', 'abc', null];

    for (const badPrice of invalidPrices) {
      const res = await request(app)
        .post('/api/admin/services')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ ...sampleService, pricePerPiece: badPrice });
      expect(res.status).toBe(400);
    }
  });

  it('rejects case-insensitive duplicate services (409) and allows re-creating after soft delete', async () => {
    const first = await request(app)
      .post('/api/admin/services')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(sampleService);
    expect(first.status).toBe(201);
    const firstId = first.body.data.service._id;

    // Duplicate with different casing & extra whitespace -> 409
    const duplicate = await request(app)
      .post('/api/admin/services')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        itemName: '  sHiRt ',
        serviceType: 'ironing',
        category: 'men',
        pricePerPiece: 60,
      });
    expect(duplicate.status).toBe(409);

    // Same itemName with different serviceType -> allowed (201)
    const differentType = await request(app)
      .post('/api/admin/services')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        itemName: 'Shirt',
        serviceType: 'washing',
        category: 'men',
        pricePerPiece: 80,
      });
    expect(differentType.status).toBe(201);

    // Soft-delete first service
    const deleted = await request(app)
      .delete(`/api/admin/services/${firstId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(deleted.status).toBe(200);

    // Re-creating the same itemName + serviceType + category after soft-delete succeeds
    const recreated = await request(app)
      .post('/api/admin/services')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        itemName: 'shirt',
        serviceType: 'ironing',
        category: 'men',
        pricePerPiece: 55,
      });
    expect(recreated.status).toBe(201);
  });

  it('hides inactive and soft-deleted services from public /api/services and reflects price updates', async () => {
    const activeCreate = await request(app)
      .post('/api/admin/services')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ itemName: 'Shirt', serviceType: 'ironing', category: 'men', pricePerPiece: 50 });

    const inactiveCreate = await request(app)
      .post('/api/admin/services')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        itemName: 'Bedsheet',
        serviceType: 'washing',
        category: 'household',
        pricePerPiece: 200,
        isActive: false,
      });

    const deletedCreate = await request(app)
      .post('/api/admin/services')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ itemName: 'Pant', serviceType: 'dry_clean', category: 'men', pricePerPiece: 300 });

    await request(app)
      .delete(`/api/admin/services/${deletedCreate.body.data.service._id}`)
      .set('Authorization', `Bearer ${adminToken}`);

    // Public rate list (no auth required) only returns active, non-deleted service
    const publicList = await request(app).get('/api/services');
    expect(publicList.status).toBe(200);
    expect(publicList.body.data.services).toHaveLength(1);
    expect(publicList.body.data.services[0].itemName).toBe('Shirt');
    expect(publicList.body.data.services[0].pricePerPiece).toBe(50);

    // Update price -> reflected on public rate list
    const activeId = activeCreate.body.data.service._id;
    const updatePrice = await request(app)
      .put(`/api/admin/services/${activeId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ itemName: 'Shirt', serviceType: 'ironing', category: 'men', pricePerPiece: 75 });
    expect(updatePrice.status).toBe(200);

    const refreshedPublic = await request(app).get('/api/services?serviceType=ironing&category=men&search=shi');
    expect(refreshedPublic.status).toBe(200);
    expect(refreshedPublic.body.data.services).toHaveLength(1);
    expect(refreshedPublic.body.data.services[0].pricePerPiece).toBe(75);

    // Toggle inactive service to active -> now appears on public rate list
    const inactiveId = inactiveCreate.body.data.service._id;
    const showRes = await request(app)
      .patch(`/api/admin/services/${inactiveId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: true });
    expect(showRes.status).toBe(200);

    const afterShowPublic = await request(app).get('/api/services');
    expect(afterShowPublic.body.data.services).toHaveLength(2);
  });

  it('returns 400 for invalid ID, 404 for missing/deleted service, and strips disallowed fields', async () => {
    const fakeId = new mongoose.Types.ObjectId().toString();

    expect(
      (
        await request(app)
          .put('/api/admin/services/not-a-valid-id')
          .set('Authorization', `Bearer ${adminToken}`)
          .send(sampleService)
      ).status
    ).toBe(400);

    expect(
      (
        await request(app)
          .put(`/api/admin/services/${fakeId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(sampleService)
      ).status
    ).toBe(404);

    expect(
      (
        await request(app)
          .patch(`/api/admin/services/${fakeId}/status`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ isActive: false })
      ).status
    ).toBe(404);

    expect(
      (
        await request(app)
          .delete(`/api/admin/services/${fakeId}`)
          .set('Authorization', `Bearer ${adminToken}`)
      ).status
    ).toBe(404);

    // Disallowed fields like isDeleted and createdBy are ignored
    const spoofRes = await request(app)
      .post('/api/admin/services')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        ...sampleService,
        isDeleted: true,
        createdBy: fakeId,
        updatedBy: fakeId,
      });

    expect(spoofRes.status).toBe(201);
    expect(spoofRes.body.data.service.isDeleted).toBe(false);
    expect(spoofRes.body.data.service.createdBy).toBe(adminUser._id.toString());
    expect(spoofRes.body.data.service.updatedBy).toBe(adminUser._id.toString());
  });

  it('supports admin search, filters, pagination, and defines the partial case-insensitive unique index', async () => {
    await request(app)
      .post('/api/admin/services')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ itemName: 'Shirt', serviceType: 'washing', category: 'men', pricePerPiece: 80 });
    await request(app)
      .post('/api/admin/services')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ itemName: 'Dupatta', serviceType: 'ironing', category: 'women', pricePerPiece: 50, isActive: false });
    await request(app)
      .post('/api/admin/services')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ itemName: 'Bedsheet', serviceType: 'dry_clean', category: 'household', pricePerPiece: 350 });

    const page1 = await request(app)
      .get('/api/admin/services?page=1&limit=2')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(page1.status).toBe(200);
    expect(page1.body.data.services).toHaveLength(2);
    expect(page1.body.data.pagination.total).toBe(3);
    expect(page1.body.data.pagination.totalPages).toBe(2);
    expect(page1.body.data.stats.activeCount).toBe(2);
    expect(page1.body.data.stats.inactiveCount).toBe(1);

    const inactiveOnly = await request(app)
      .get('/api/admin/services?status=inactive&category=women')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(inactiveOnly.status).toBe(200);
    expect(inactiveOnly.body.data.services).toHaveLength(1);
    expect(inactiveOnly.body.data.services[0].itemName).toBe('Dupatta');

    const indexes = await Service.collection.indexes();
    const uniqIndex = indexes.find((idx) => idx.name === 'uniq_active_service_item_type_category');
    expect(uniqIndex).toBeDefined();
    expect(uniqIndex.unique).toBe(true);
    expect(uniqIndex.partialFilterExpression).toEqual({ isDeleted: false });
    expect(uniqIndex.collation?.locale).toBe('en');
    expect(uniqIndex.collation?.strength).toBe(2);
  });

  it('allows admin to upload and save service images while rejecting non-admins and invalid image inputs', async () => {
    // 1x1 transparent PNG
    const validPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

    // Customer & rider blocked from upload
    const customerUpload = await request(app)
      .post('/api/admin/services/upload-image')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ imageData: validPngDataUrl });
    expect(customerUpload.status).toBe(403);

    // Invalid format rejected
    const badFormat = await request(app)
      .post('/api/admin/services/upload-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ imageData: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' });
    expect(badFormat.status).toBe(400);

    // Admin uploads valid PNG
    const uploadRes = await request(app)
      .post('/api/admin/services/upload-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ imageData: validPngDataUrl });
    expect(uploadRes.status).toBe(201);
    const uploadedUrl = uploadRes.body.data.imageUrl;
    expect(uploadedUrl).toMatch(/^\/api\/uploads\/services\/srv-.*\.png$/);

    // Uploaded image is served statically
    const served = await request(app).get(uploadedUrl);
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toMatch(/image\/png/);

    // Invalid imageUrl scheme rejected
    const badUrlRes = await request(app)
      .post('/api/admin/services')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ...sampleService, imageUrl: 'javascript:alert(1)' });
    expect(badUrlRes.status).toBe(400);

    // Save uploaded imageUrl on create and read back on public rate list
    const created = await request(app)
      .post('/api/admin/services')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ...sampleService, imageUrl: uploadedUrl });
    expect(created.status).toBe(201);
    expect(created.body.data.service.imageUrl).toBe(uploadedUrl);

    const publicList = await request(app).get('/api/services');
    expect(publicList.status).toBe(200);
    expect(publicList.body.data.services[0].imageUrl).toBe(uploadedUrl);

    // Update imageUrl to a studio preset path
    const updated = await request(app)
      .put(`/api/admin/services/${created.body.data.service._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ...sampleService, imageUrl: '/images/products/shirt.jpg' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.service.imageUrl).toBe('/images/products/shirt.jpg');

    // Clean up test upload file
    const filename = path.basename(uploadedUrl);
    await fs.unlink(path.resolve(process.cwd(), 'uploads/services', filename)).catch(() => {});
  });
});
