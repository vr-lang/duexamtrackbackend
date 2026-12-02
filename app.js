const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const env = require('./config/env');
const { getRootInfo, getHealth } = require('./controllers/healthController');
const publicRoutes = require('./routes/publicRoutes');
const adminRoutes = require('./routes/adminRoutes');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');

const app = express();

const LOCALHOST_ORIGIN_REGEX = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

function normalizeOrigin(origin) {
  return String(origin || '').trim().replace(/\/+$/, '');
}

const configuredOrigins = (env.clientOrigin || '')
  .split(',')
  .map(normalizeOrigin)
  .filter(Boolean);

const allowedOrigins = new Set([
  'https://duexamtrackfrontend-dist-oxyahpp4x-vr-langs-projects.vercel.app',
  'https://duexamtrackfrontend-dist.vercel.app',
  ...configuredOrigins
]);

const corsOptions = {
  origin(origin, callback) {
    if (!origin) {
      return callback(null, true);
    }
    const normalized = normalizeOrigin(origin);
    if (allowedOrigins.has(normalized) || LOCALHOST_ORIGIN_REGEX.test(normalized)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Accept'],
  optionsSuccessStatus: 204
};

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: false,
    frameguard: false
  })
);

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

if (env.nodeEnv !== 'test') {
  app.use(morgan('dev'));
}

app.use(express.json({ limit: '35mb' }));
app.use(express.urlencoded({ extended: true, limit: '35mb' }));

// Serve only published/admin datesheet PDFs statically (never serve tmp admit cards)
app.use(
  '/uploads/datesheets',
  express.static(env.datesheetsUploadDir, {
    maxAge: '1h',
    setHeaders: (res) => {
      res.setHeader('Content-Type', 'application/pdf');
    }
  })
);

app.get('/', getRootInfo);
app.get('/health', getHealth);

app.use('/api', publicRoutes);
app.use('/api/admin', adminRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
