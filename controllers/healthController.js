const mongoose = require('mongoose');
const env = require('../config/env');

const READY_STATE_LABELS = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting'
};

function getDatabaseState() {
  const readyState = mongoose.connection.readyState;
  return {
    status: READY_STATE_LABELS[readyState] || 'unknown',
    connected: readyState === 1
  };
}

function getRootInfo(_req, res) {
  const database = getDatabaseState();
  return res.status(200).json({
    success: true,
    service: 'du-exam-tracker-api',
    status: database.connected ? 'ok' : 'degraded',
    endpoints: {
      health: '/health',
      apiHealth: '/api/health',
      readiness: '/api/health/ready'
    }
  });
}

function getHealth(_req, res) {
  const database = getDatabaseState();
  return res.status(200).json({
    success: true,
    status: database.connected ? 'ok' : 'degraded',
    service: 'du-exam-tracker-api',
    environment: env.nodeEnv,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    database
  });
}

async function getReadiness(_req, res) {
  const database = getDatabaseState();
  if (!database.connected || !mongoose.connection.db) {
    return res.status(503).json({
      success: false,
      status: 'unavailable',
      service: 'du-exam-tracker-api',
      timestamp: new Date().toISOString(),
      database
    });
  }

  try {
    await mongoose.connection.db.admin().ping();
    return res.status(200).json({
      success: true,
      status: 'ready',
      service: 'du-exam-tracker-api',
      timestamp: new Date().toISOString(),
      database
    });
  } catch (_err) {
    return res.status(503).json({
      success: false,
      status: 'unavailable',
      service: 'du-exam-tracker-api',
      timestamp: new Date().toISOString(),
      database: { status: 'error', connected: false }
    });
  }
}

module.exports = {
  getRootInfo,
  getHealth,
  getReadiness
};
