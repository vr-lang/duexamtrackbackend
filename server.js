const env = require('./config/env');
const { connectDatabase } = require('./config/db');
const { ensureAdminAccount, ensureDefaultCourses } = require('./services/seedService');
const app = require('./app');

async function startServer() {
  try {
    await connectDatabase();
    await ensureAdminAccount();
    await ensureDefaultCourses();

    const server = app.listen(env.port, () => {
      console.log(`[Server] DU Exam Tracker API running on http://localhost:${env.port}`);
    });
    // Allow sufficient time for large (up to 30 MB) PDF uploads and extraction
    server.requestTimeout = 5 * 60 * 1000;
    server.headersTimeout = 60 * 1000;

    const shutdown = async () => {
      console.log('[Server] Shutting down gracefully...');
      server.close(() => process.exit(0));
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } catch (err) {
    console.error('[Startup Error]', err);
    process.exit(1);
  }
}

startServer();
