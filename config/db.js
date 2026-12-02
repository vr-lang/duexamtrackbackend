const mongoose = require('mongoose');
const env = require('./env');

let memoryServer = null;

async function connectDatabase() {
  if (mongoose.connection.readyState === 1) {
    return { mode: memoryServer ? 'in-memory' : 'mongodb', uri: mongoose.connection.host };
  }

  if (env.useInMemoryDb) {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    memoryServer = await MongoMemoryServer.create();
    const uri = memoryServer.getUri();
    await mongoose.connect(uri);
    console.log('[DB] Connected to MongoDB Memory Server');
    return { mode: 'in-memory', uri };
  }

  try {
    await mongoose.connect(env.mongodbUri, {
      serverSelectionTimeoutMS: 5000,
      maxPoolSize: 15,
      minPoolSize: 2,
      socketTimeoutMS: 45000
    });
    console.log('[DB] Connected to MongoDB');
    return { mode: 'mongodb', uri: env.mongodbUri };
  } catch (err) {
    if (env.allowInMemoryFallback && env.nodeEnv !== 'production') {
      console.warn(`[DB] MongoDB unavailable (${err.message}). Starting MongoMemoryServer fallback for development...`);
      const { MongoMemoryServer } = require('mongodb-memory-server');
      memoryServer = await MongoMemoryServer.create();
      const uri = memoryServer.getUri();
      await mongoose.connect(uri);
      console.log('[DB] Connected to MongoDB Memory Server fallback');
      return { mode: 'in-memory-fallback', uri };
    }
    throw err;
  }
}

async function disconnectDatabase() {
  await mongoose.disconnect();
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}

module.exports = {
  connectDatabase,
  disconnectDatabase
};
