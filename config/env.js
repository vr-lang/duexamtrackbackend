const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const env = {
  port: Number(process.env.PORT) || 5001,
  nodeEnv: process.env.NODE_ENV || 'development',
  mongodbUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/du-exam-tracker',
  useInMemoryDb: process.env.USE_IN_MEMORY_DB === 'true',
  allowInMemoryFallback: process.env.ALLOW_IN_MEMORY_FALLBACK === 'true',
  jwtSecret: process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' ? '' : 'dev-only-jwt-secret-change-me'),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',
  adminEmail: process.env.ADMIN_EMAIL || 'admin@duexamtracker.in',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  fileStorageConfig: process.env.FILE_STORAGE_CONFIG || 'local',
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB) || 30,
  maxUploadBytes: (Number(process.env.MAX_UPLOAD_MB) || 30) * 1024 * 1024,
  uploadsDir: path.resolve(__dirname, '../uploads'),
  datesheetsUploadDir: path.resolve(__dirname, '../uploads/datesheets'),
  tmpUploadDir: path.resolve(__dirname, '../uploads/tmp')
};

if (env.nodeEnv === 'production' && (!env.jwtSecret || env.jwtSecret.length < 16)) {
  throw new Error('JWT_SECRET must be set (min 16 chars) in production.');
}

module.exports = env;
