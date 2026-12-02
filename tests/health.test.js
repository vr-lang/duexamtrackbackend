const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.USE_IN_MEMORY_DB = 'true';
process.env.JWT_SECRET = 'test-jwt-secret-key-for-du-exam-tracker';

const { connectDatabase, disconnectDatabase } = require('../config/db');
const app = require('../app');

describe('Health Check Endpoints', () => {
  before(async () => {
    await connectDatabase();
  });

  after(async () => {
    await disconnectDatabase();
  });

  it('GET / returns service status and health endpoint pointers', async () => {
    const res = await request(app).get('/');
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.service, 'du-exam-tracker-api');
    assert.equal(res.body.status, 'ok');
    assert.deepEqual(res.body.endpoints, {
      health: '/health',
      apiHealth: '/api/health',
      readiness: '/api/health/ready'
    });
  });

  it('GET /health and GET /api/health return 200 with uptime and connected database status', async () => {
    for (const endpoint of ['/health', '/api/health']) {
      const res = await request(app).get(endpoint);
      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.equal(res.body.status, 'ok');
      assert.equal(res.body.service, 'du-exam-tracker-api');
      assert.equal(typeof res.body.uptimeSeconds, 'number');
      assert.ok(res.body.timestamp);
      assert.deepEqual(res.body.database, {
        status: 'connected',
        connected: true
      });
    }
  });

  it('GET /api/health/ready returns 200 when database ping succeeds and 503 when disconnected', async () => {
    const readyRes = await request(app).get('/api/health/ready');
    assert.equal(readyRes.status, 200);
    assert.equal(readyRes.body.success, true);
    assert.equal(readyRes.body.status, 'ready');
    assert.equal(readyRes.body.database.connected, true);

    await disconnectDatabase();

    const downRes = await request(app).get('/api/health/ready');
    assert.equal(downRes.status, 503);
    assert.equal(downRes.body.success, false);
    assert.equal(downRes.body.status, 'unavailable');
    assert.equal(downRes.body.database.connected, false);

    // Liveness endpoint stays 200 with degraded status
    const liveRes = await request(app).get('/health');
    assert.equal(liveRes.status, 200);
    assert.equal(liveRes.body.status, 'degraded');
    assert.equal(liveRes.body.database.connected, false);
  });
});
