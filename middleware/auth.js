const jwt = require('jsonwebtoken');
const env = require('../config/env');
const Admin = require('../models/Admin');

const adminProfileCache = new Map();
const ADMIN_CACHE_TTL_MS = 30000;

async function requireAdminAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      return res.status(401).json({ success: false, message: 'Invalid authentication token.' });
    }

    const decoded = jwt.verify(token, env.jwtSecret);
    const cacheKey = String(decoded.id);
    const now = Date.now();
    let admin = null;

    if (env.nodeEnv !== 'test') {
      const cached = adminProfileCache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        admin = cached.admin;
      }
    }

    if (!admin) {
      admin = await Admin.findById(decoded.id).select('-passwordHash').lean();
      if (!admin) {
        adminProfileCache.delete(cacheKey);
        return res.status(401).json({ success: false, message: 'Admin account no longer exists.' });
      }
      if (env.nodeEnv !== 'test') {
        if (adminProfileCache.size >= 50) {
          adminProfileCache.delete(adminProfileCache.keys().next().value);
        }
        adminProfileCache.set(cacheKey, { admin, expiresAt: now + ADMIN_CACHE_TTL_MS });
      }
    }

    req.admin = admin;
    return next();
  } catch (err) {
    return res.status(401).json({ success: false, message: 'Session expired or invalid token.' });
  }
}

module.exports = { requireAdminAuth };
