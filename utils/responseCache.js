const env = require('../config/env');

const store = new Map();
const MAX_KEYS = 150;

function getCache(key) {
  if (env.nodeEnv === 'test') return null;
  const hit = store.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    store.delete(key);
    return null;
  }
  return hit.value;
}

function setCache(key, value, ttlMs = 30000) {
  if (env.nodeEnv === 'test') return;
  if (store.size >= MAX_KEYS) {
    const oldest = store.keys().next().value;
    store.delete(oldest);
  }
  store.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function invalidateCacheByPrefix(prefix) {
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) {
      store.delete(key);
    }
  }
}

function invalidatePublicCache() {
  invalidateCacheByPrefix('public:');
}

module.exports = {
  getCache,
  setCache,
  invalidateCacheByPrefix,
  invalidatePublicCache
};
