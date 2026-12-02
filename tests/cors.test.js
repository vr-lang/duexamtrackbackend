const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.USE_IN_MEMORY_DB = 'true';
process.env.JWT_SECRET = 'test-jwt-secret-key-for-du-exam-tracker';
process.env.ADMIN_EMAIL = 'admin@duexamtracker.in';
process.env.ADMIN_PASSWORD = 'TestAdminPassword!2026';

const { connectDatabase, disconnectDatabase } = require('../config/db');
const { ensureAdminAccount, ensureDefaultCourses } = require('../services/seedService');
const app = require('../app');

const VERCEL_ORIGIN = 'https://duexamtrackfrontend-dist-oxyahpp4x-vr-langs-projects.vercel.app';
const LOCAL_ORIGIN = 'http://localhost:5173';
const DISALLOWED_ORIGIN = 'https://unauthorized-site.example.com';

describe('CORS Configuration Tests', () => {
  let adminToken = '';

  before(async () => {
    await connectDatabase();
    await ensureAdminAccount();
    await ensureDefaultCourses();
  });

  after(async () => {
    await disconnectDatabase();
  });

  it('allows OPTIONS preflight requests from the deployed Vercel origin with required methods and headers', async () => {
    const res = await request(app)
      .options('/api/courses')
      .set('Origin', VERCEL_ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'Content-Type, Authorization, Accept');

    assert.equal(res.status, 204);
    assert.equal(res.headers['access-control-allow-origin'], VERCEL_ORIGIN);
    assert.equal(res.headers['access-control-allow-credentials'], 'true');
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      assert.ok(
        res.headers['access-control-allow-methods']?.includes(method),
        `Expected method ${method} in Access-Control-Allow-Methods`
      );
    }
    for (const header of ['Content-Type', 'Authorization', 'Accept']) {
      assert.ok(
        res.headers['access-control-allow-headers']?.includes(header),
        `Expected header ${header} in Access-Control-Allow-Headers`
      );
    }
  });

  it('returns Access-Control-Allow-Origin for GET /api/courses and GET /api/datesheets', async () => {
    const coursesRes = await request(app).get('/api/courses').set('Origin', VERCEL_ORIGIN);
    assert.equal(coursesRes.status, 200);
    assert.equal(coursesRes.body.success, true);
    assert.equal(coursesRes.headers['access-control-allow-origin'], VERCEL_ORIGIN);
    assert.equal(coursesRes.headers['access-control-allow-credentials'], 'true');

    const datesheetsRes = await request(app).get('/api/datesheets').set('Origin', VERCEL_ORIGIN);
    assert.equal(datesheetsRes.status, 200);
    assert.equal(datesheetsRes.body.success, true);
    assert.equal(datesheetsRes.headers['access-control-allow-origin'], VERCEL_ORIGIN);
    assert.equal(datesheetsRes.headers['access-control-allow-credentials'], 'true');
  });

  it('supports admin login and authenticated admin API requests with CORS headers', async () => {
    const loginRes = await request(app)
      .post('/api/admin/login')
      .set('Origin', VERCEL_ORIGIN)
      .send({
        email: process.env.ADMIN_EMAIL,
        password: process.env.ADMIN_PASSWORD
      });

    assert.equal(loginRes.status, 200);
    assert.ok(loginRes.body.token);
    assert.equal(loginRes.headers['access-control-allow-origin'], VERCEL_ORIGIN);
    assert.equal(loginRes.headers['access-control-allow-credentials'], 'true');
    adminToken = loginRes.body.token;

    const dashRes = await request(app)
      .get('/api/admin/dashboard')
      .set('Origin', VERCEL_ORIGIN)
      .set('Authorization', `Bearer ${adminToken}`);

    assert.equal(dashRes.status, 200);
    assert.equal(dashRes.body.success, true);
    assert.equal(dashRes.headers['access-control-allow-origin'], VERCEL_ORIGIN);
    assert.equal(dashRes.headers['access-control-allow-credentials'], 'true');
  });

  it('includes CORS headers on API error responses for allowed origins', async () => {
    const unauthRes = await request(app).get('/api/admin/dashboard').set('Origin', VERCEL_ORIGIN);
    assert.equal(unauthRes.status, 401);
    assert.equal(unauthRes.headers['access-control-allow-origin'], VERCEL_ORIGIN);

    const notFoundRes = await request(app).get('/api/non-existent-route').set('Origin', VERCEL_ORIGIN);
    assert.equal(notFoundRes.status, 404);
    assert.equal(notFoundRes.headers['access-control-allow-origin'], VERCEL_ORIGIN);
  });

  it('allows localhost development origins and omits Access-Control-Allow-Origin for unknown origins', async () => {
    const localRes = await request(app).get('/api/courses').set('Origin', LOCAL_ORIGIN);
    assert.equal(localRes.status, 200);
    assert.equal(localRes.headers['access-control-allow-origin'], LOCAL_ORIGIN);
    assert.equal(localRes.headers['access-control-allow-credentials'], 'true');

    const blockedRes = await request(app).get('/api/courses').set('Origin', DISALLOWED_ORIGIN);
    assert.equal(blockedRes.headers['access-control-allow-origin'], undefined);
  });
});
