import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.COOKIE_SECURE = 'false';
process.env.COOKIE_SAME_SITE = 'lax';
process.env.BCRYPT_SALT_ROUNDS = '4';
process.env.JWT_ACCESS_SECRET = 'test_access_secret_phase1_9876543210abcdef';
process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_phase1_0123456789fedcba';

const { createApp } = await import('../src/app.js');
const { User, USER_ROLES } = await import('../src/models/User.js');
const { RefreshToken } = await import('../src/models/RefreshToken.js');

const ORIGIN = 'http://localhost:5173';

function extractCookie(setCookieHeaders, name = 'refreshToken') {
  if (!Array.isArray(setCookieHeaders)) return null;
  const match = setCookieHeaders.find((c) => c.startsWith(`${name}=`));
  if (!match) return null;
  return match.split(';')[0];
}

describe('Phase 1: Authentication & User Management API', () => {
  let mongoServer;
  let app;

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    await Promise.all([User.init(), RefreshToken.init()]);
    app = createApp({ enableLoginRateLimit: false });
  }, 120000);

  afterAll(async () => {
    await mongoose.disconnect();
    if (mongoServer) {
      await mongoServer.stop();
    }
  });

  beforeEach(async () => {
    await Promise.all([User.deleteMany({}), RefreshToken.deleteMany({})]);
  });

  const validCustomerPayload = {
    name: 'Ali Raza',
    phone: '+923001112233',
    password: 'Password123',
    address: {
      houseNo: '42-B',
      street: 'Street 7, Sector K',
      phase: 2,
      landmark: 'Near Central Park',
    },
  };

  it('registers a customer, sets httpOnly refresh cookie, and never leaks password', async () => {
    const res = await request(app).post('/api/auth/register').send(validCustomerPayload);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.accessToken).toBeTypeOf('string');
    expect(res.body.data.user.role).toBe('customer');
    expect(res.body.data.user.password).toBeUndefined();
    expect(res.body.data.user.address.houseNo).toBe('42-B');

    const cookies = res.headers['set-cookie'];
    expect(cookies).toBeDefined();
    expect(cookies[0]).toContain('refreshToken=');
    expect(cookies[0]).toContain('HttpOnly');
    expect(cookies[0]).toContain('SameSite=Lax');

    const tokenCount = await RefreshToken.countDocuments();
    expect(tokenCount).toBe(1);
  });

  it('returns 409 Conflict on duplicate phone registration', async () => {
    const first = await request(app).post('/api/auth/register').send(validCustomerPayload);
    expect(first.status).toBe(201);

    const dup = await request(app).post('/api/auth/register').send({
      ...validCustomerPayload,
      name: 'Duplicate User',
    });
    expect(dup.status).toBe(409);
    expect(dup.body.success).toBe(false);
  });

  it('rejects customer signup without houseNo or with invalid phase/phone', async () => {
    const missingHouseNo = await request(app)
      .post('/api/auth/register')
      .send({
        ...validCustomerPayload,
        address: { street: 'Street 7', phase: 2 },
      });
    expect(missingHouseNo.status).toBe(400);

    const invalidPhase = await request(app)
      .post('/api/auth/register')
      .send({
        ...validCustomerPayload,
        phone: '+923001112234',
        address: { houseNo: '12', street: 'Street 7', phase: 5 },
      });
    expect(invalidPhase.status).toBe(400);

    const invalidPhone = await request(app)
      .post('/api/auth/register')
      .send({
        ...validCustomerPayload,
        phone: '03001112233',
      });
    expect(invalidPhone.status).toBe(400);
  });

  it('ignores role: "admin" in public signup and creates a customer', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        ...validCustomerPayload,
        role: 'admin',
      });

    expect(res.status).toBe(201);
    expect(res.body.data.user.role).toBe('customer');

    const dbUser = await User.findOne({ phone: validCustomerPayload.phone });
    expect(dbUser.role).toBe('customer');
  });

  it('returns 403 when customer or rider calls admin APIs', async () => {
    const customerRes = await request(app).post('/api/auth/register').send(validCustomerPayload);
    const customerToken = customerRes.body.data.accessToken;

    const customerUsersRes = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(customerUsersRes.status).toBe(403);

    const customerCreateRiderRes = await request(app)
      .post('/api/admin/riders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ name: 'Test Rider', phone: '+923009998877', password: 'Password123' });
    expect(customerCreateRiderRes.status).toBe(403);

    await User.create({
      name: 'Rider One',
      phone: '+923004445566',
      password: 'Password123',
      role: USER_ROLES.RIDER,
    });
    const riderLogin = await request(app)
      .post('/api/auth/login')
      .send({ phone: '+923004445566', password: 'Password123' });
    const riderToken = riderLogin.body.data.accessToken;

    const riderAdminRes = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${riderToken}`);
    expect(riderAdminRes.status).toBe(403);
  });

  it('rotates refresh token on /refresh, rejects old token reuse, and enforces CSRF Origin check', async () => {
    const reg = await request(app).post('/api/auth/register').send(validCustomerPayload);
    const firstCookie = extractCookie(reg.headers['set-cookie']);

    // CSRF protection: missing Origin rejected with 403
    const noOrigin = await request(app).post('/api/auth/refresh').set('Cookie', firstCookie);
    expect(noOrigin.status).toBe(403);

    // CSRF protection: untrusted Origin rejected with 403
    const badOrigin = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', 'https://evil.example.com')
      .set('Cookie', firstCookie);
    expect(badOrigin.status).toBe(403);

    // Valid Origin refreshes and rotates token
    const refreshed = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', ORIGIN)
      .set('Cookie', firstCookie);
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.data.accessToken).toBeTypeOf('string');
    const secondCookie = extractCookie(refreshed.headers['set-cookie']);
    expect(secondCookie).toBeTruthy();
    expect(secondCookie).not.toBe(firstCookie);

    // Reusing the rotated first refresh token fails with 401
    const reuseAttempt = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', ORIGIN)
      .set('Cookie', firstCookie);
    expect(reuseAttempt.status).toBe(401);
  });

  it('revokes refresh token on logout so old refresh token no longer works', async () => {
    const reg = await request(app).post('/api/auth/register').send(validCustomerPayload);
    const cookie = extractCookie(reg.headers['set-cookie']);

    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie);
    expect(logoutRes.status).toBe(200);

    const refreshAfterLogout = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie);
    expect(refreshAfterLogout.status).toBe(401);
  });

  it('allows profile GET/PATCH and revokes old sessions on password change', async () => {
    const reg = await request(app).post('/api/auth/register').send(validCustomerPayload);
    const oldAccessToken = reg.body.data.accessToken;
    const oldCookie = extractCookie(reg.headers['set-cookie']);

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${oldAccessToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.user.phone).toBe(validCustomerPayload.phone);

    const updateRes = await request(app)
      .patch('/api/auth/me')
      .set('Authorization', `Bearer ${oldAccessToken}`)
      .send({
        name: 'Ali Updated',
        address: { houseNo: '99-A', street: 'Street 12', phase: 4, landmark: 'Near Gate' },
      });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.user.name).toBe('Ali Updated');
    expect(updateRes.body.data.user.address.phase).toBe(4);

    const changePwdRes = await request(app)
      .patch('/api/auth/change-password')
      .set('Authorization', `Bearer ${oldAccessToken}`)
      .send({ currentPassword: 'Password123', newPassword: 'NewPassword456' });
    expect(changePwdRes.status).toBe(200);
    const newAccessToken = changePwdRes.body.data.accessToken;

    // Old access token and old refresh token are immediately revoked
    const oldAccessCheck = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${oldAccessToken}`);
    expect(oldAccessCheck.status).toBe(401);

    const oldRefreshCheck = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', ORIGIN)
      .set('Cookie', oldCookie);
    expect(oldRefreshCheck.status).toBe(401);

    // Fresh access token from password change still works
    const newAccessCheck = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${newAccessToken}`);
    expect(newAccessCheck.status).toBe(200);
  });

  it('supports admin user listing, rider creation, deactivation blocking, and password reset', async () => {
    const admin = await User.create({
      name: 'Super Admin',
      phone: '+923001234567',
      password: 'AdminPassword1',
      role: USER_ROLES.ADMIN,
    });
    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({ phone: '+923001234567', password: 'AdminPassword1' });
    const adminToken = adminLogin.body.data.accessToken;

    // Create customer + rider
    const customerReg = await request(app).post('/api/auth/register').send(validCustomerPayload);
    const customerId = customerReg.body.data.user._id;
    const customerAccess = customerReg.body.data.accessToken;
    const customerCookie = extractCookie(customerReg.headers['set-cookie']);

    const riderCreate = await request(app)
      .post('/api/admin/riders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Bilal Rider', phone: '+923112223344', password: 'RiderPassword1' });
    expect(riderCreate.status).toBe(201);
    expect(riderCreate.body.data.user.role).toBe('rider');

    // Duplicate rider phone -> 409
    const dupRider = await request(app)
      .post('/api/admin/riders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Bilal Dup', phone: '+923112223344', password: 'RiderPassword1' });
    expect(dupRider.status).toBe(409);

    // Search, role filter & pagination
    const listRiders = await request(app)
      .get('/api/admin/users?role=rider&search=Bilal&page=1&limit=5')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRiders.status).toBe(200);
    expect(listRiders.body.data.users).toHaveLength(1);
    expect(listRiders.body.data.users[0].phone).toBe('+923112223344');

    // Admin cannot deactivate self
    const selfDeactivate = await request(app)
      .patch(`/api/admin/users/${admin._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false });
    expect(selfDeactivate.status).toBe(400);

    // Deactivate customer -> blocks active token, refresh token, and login
    const deactivate = await request(app)
      .patch(`/api/admin/users/${customerId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false });
    expect(deactivate.status).toBe(200);
    expect(deactivate.body.data.user.isActive).toBe(false);

    const blockedMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${customerAccess}`);
    expect(blockedMe.status).toBe(403);

    const blockedRefresh = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', ORIGIN)
      .set('Cookie', customerCookie);
    expect(blockedRefresh.status).toBe(401);

    const blockedLogin = await request(app)
      .post('/api/auth/login')
      .send({ phone: validCustomerPayload.phone, password: validCustomerPayload.password });
    expect(blockedLogin.status).toBe(403);

    // Reactivate customer, log in, then admin resets password -> old sessions revoked
    await request(app)
      .patch(`/api/admin/users/${customerId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: true });

    const customerLogin = await request(app)
      .post('/api/auth/login')
      .send({ phone: validCustomerPayload.phone, password: validCustomerPayload.password });
    expect(customerLogin.status).toBe(200);
    const preResetAccess = customerLogin.body.data.accessToken;
    const preResetCookie = extractCookie(customerLogin.headers['set-cookie']);

    const resetPwd = await request(app)
      .patch(`/api/admin/users/${customerId}/password`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ newPassword: 'ResetPassword99' });
    expect(resetPwd.status).toBe(200);

    const afterResetMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${preResetAccess}`);
    expect(afterResetMe.status).toBe(401);

    const afterResetRefresh = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', ORIGIN)
      .set('Cookie', preResetCookie);
    expect(afterResetRefresh.status).toBe(401);

    const newPwdLogin = await request(app)
      .post('/api/auth/login')
      .send({ phone: validCustomerPayload.phone, password: 'ResetPassword99' });
    expect(newPwdLogin.status).toBe(200);
  });

  it('rate limits login after 5 failed attempts in 15 minutes', async () => {
    const rateLimitedApp = createApp({ enableLoginRateLimit: true });

    await request(rateLimitedApp).post('/api/auth/register').send(validCustomerPayload);

    // Successful login does not count toward failed attempt quota
    const okLogin = await request(rateLimitedApp)
      .post('/api/auth/login')
      .send({ phone: validCustomerPayload.phone, password: validCustomerPayload.password });
    expect(okLogin.status).toBe(200);

    for (let i = 0; i < 5; i += 1) {
      const fail = await request(rateLimitedApp)
        .post('/api/auth/login')
        .send({ phone: validCustomerPayload.phone, password: 'WrongPassword1' });
      expect(fail.status).toBe(401);
    }

    const sixthAttempt = await request(rateLimitedApp)
      .post('/api/auth/login')
      .send({ phone: validCustomerPayload.phone, password: 'WrongPassword1' });
    expect(sixthAttempt.status).toBe(429);
  });

  it('defines a TTL index on refreshtokens.expiresAt', async () => {
    const indexes = await RefreshToken.collection.indexes();
    const ttlIndex = indexes.find(
      (idx) => idx.key?.expiresAt === 1 && idx.expireAfterSeconds === 0
    );
    expect(ttlIndex).toBeDefined();
  });
});
