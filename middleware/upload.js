const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const env = require('../config/env');

fs.mkdirSync(env.datesheetsUploadDir, { recursive: true });
fs.mkdirSync(env.tmpUploadDir, { recursive: true });

function safeExtension(originalName) {
  return path.extname(originalName || '').toLowerCase();
}

async function hasPdfMagicHeader(filePath) {
  let handle;
  try {
    handle = await fsp.open(filePath, 'r');
    const buf = Buffer.alloc(5);
    const { bytesRead } = await handle.read(buf, 0, 5, 0);
    return bytesRead === 5 && buf.toString('ascii') === '%PDF-';
  } catch (_e) {
    return false;
  } finally {
    if (handle) await handle.close();
  }
}

const admitCardStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, env.tmpUploadDir),
  filename: (_req, file, cb) => {
    const ext = safeExtension(file.originalname) || '.bin';
    const token = crypto.randomBytes(16).toString('hex');
    cb(null, `admit-${Date.now()}-${token}${ext}`);
  }
});

const datesheetStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, env.datesheetsUploadDir),
  filename: (_req, file, cb) => {
    const base = path
      .basename(file.originalname || 'datesheet', path.extname(file.originalname || ''))
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 60)
      .toLowerCase();
    const token = crypto.randomBytes(6).toString('hex');
    cb(null, `${base || 'datesheet'}-${Date.now()}-${token}.pdf`);
  }
});

const ALLOWED_ADMIT_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/jpg', 'image/png']);
const ALLOWED_ADMIT_EXTS = new Set(['.pdf', '.jpg', '.jpeg', '.png']);

const admitCardUpload = multer({
  storage: admitCardStorage,
  limits: { fileSize: env.maxUploadBytes },
  fileFilter: (_req, file, cb) => {
    const ext = safeExtension(file.originalname);
    if (!ALLOWED_ADMIT_TYPES.has(file.mimetype) || !ALLOWED_ADMIT_EXTS.has(ext)) {
      const err = new Error('Invalid file type. Only PDF, JPG, JPEG, and PNG files are allowed.');
      err.statusCode = 400;
      return cb(err);
    }
    return cb(null, true);
  }
});

const datesheetPdfUpload = multer({
  storage: datesheetStorage,
  limits: { fileSize: env.maxUploadBytes },
  fileFilter: (_req, file, cb) => {
    const ext = safeExtension(file.originalname);
    const validMime = file.mimetype === 'application/pdf' || file.mimetype === 'application/x-pdf';
    if (!validMime || ext !== '.pdf') {
      const err = new Error('Please upload a valid PDF file.');
      err.statusCode = 400;
      return cb(err);
    }
    return cb(null, true);
  }
});

module.exports = {
  admitCardUpload,
  datesheetPdfUpload,
  hasPdfMagicHeader
};
