const { connectDatabase, disconnectDatabase } = require('../config/db');
const { seedSampleDatabase } = require('../services/seedService');

async function main() {
  try {
    await connectDatabase();
    const res = await seedSampleDatabase();
    console.log('[Seed]', res.message);
  } catch (err) {
    console.error('[Seed Error]', err);
    process.exitCode = 1;
  } finally {
    await disconnectDatabase();
  }
}

main();
