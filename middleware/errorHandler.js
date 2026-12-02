const multer = require('multer');
const env = require('../config/env');

function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`
  });
}

function errorHandler(err, _req, res, _next) {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        success: false,
        message: `File size exceeds the maximum limit of ${env.maxUploadMb} MB.`
      });
    }
    return res.status(400).json({
      success: false,
      message: err.message || 'Upload failed. Please try again.'
    });
  }

  if (err.type === 'entity.too.large') {
    return res.status(413).json({
      success: false,
      message: `Request payload exceeds the maximum limit of ${env.maxUploadMb} MB.`
    });
  }

  if (err.name === 'ValidationError') {
    const details = Object.values(err.errors || {}).map((e) => e.message);
    return res.status(400).json({
      success: false,
      message: details[0] || 'Validation failed.',
      details
    });
  }

  if (err.name === 'CastError') {
    return res.status(400).json({
      success: false,
      message: 'Invalid identifier provided.'
    });
  }

  if (err.code === 11000) {
    return res.status(409).json({
      success: false,
      message: 'A record with the same unique key already exists.'
    });
  }

  const statusCode = err.statusCode || 500;
  if (statusCode >= 500 && env.nodeEnv !== 'test') {
    console.error('[API Error]', err);
  }

  return res.status(statusCode).json({
    success: false,
    message: statusCode >= 500 && env.nodeEnv === 'production'
      ? 'An unexpected server error occurred.'
      : (err.message || 'An unexpected server error occurred.')
  });
}

module.exports = {
  notFoundHandler,
  errorHandler
};
