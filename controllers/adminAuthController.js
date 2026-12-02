const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const Admin = require('../models/Admin');

async function loginAdmin(req, res, next) {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Email and password are required.'
      });
    }

    const admin = await Admin.findOne({ email: String(email).toLowerCase().trim() });
    if (!admin) {
      return res.status(401).json({
        success: false,
        message: 'Invalid administrator credentials.'
      });
    }

    const isMatch = await bcrypt.compare(String(password), admin.passwordHash);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid administrator credentials.'
      });
    }

    const token = jwt.sign(
      { id: String(admin._id), email: admin.email, role: admin.role },
      env.jwtSecret,
      { expiresIn: env.jwtExpiresIn }
    );

    return res.json({
      success: true,
      token,
      admin: {
        id: String(admin._id),
        email: admin.email,
        role: admin.role
      }
    });
  } catch (err) {
    return next(err);
  }
}

async function getAdminProfile(req, res) {
  return res.json({
    success: true,
    admin: req.admin
  });
}

module.exports = {
  loginAdmin,
  getAdminProfile
};
