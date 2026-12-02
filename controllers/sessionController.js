const ExaminationSession = require('../models/ExaminationSession');
const { getCache, setCache, invalidatePublicCache } = require('../utils/responseCache');
const { logAdminActivity } = require('./adminController');

async function listPublicSessions(_req, res, next) {
  try {
    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
    const cached = getCache('public:sessions');
    if (cached) {
      return res.json(cached);
    }

    const sessions = await ExaminationSession.find({ status: 'published' })
      .sort({ academicYear: -1, createdAt: -1 })
      .lean();
    const payload = { success: true, sessions };
    setCache('public:sessions', payload, 60000);
    return res.json(payload);
  } catch (err) {
    return next(err);
  }
}

async function listAdminSessions(_req, res, next) {
  try {
    const sessions = await ExaminationSession.find()
      .sort({ createdAt: -1 })
      .lean();
    return res.json({ success: true, sessions });
  } catch (err) {
    return next(err);
  }
}

async function createSession(req, res, next) {
  try {
    const { sessionName, academicYear, semester, examinationType, status } = req.body || {};
    if (!sessionName || !academicYear || !semester || !examinationType) {
      return res.status(400).json({
        success: false,
        message: 'Session name, academic year, semester, and examination type are required.'
      });
    }

    const session = await ExaminationSession.create({
      sessionName,
      academicYear,
      semester,
      examinationType,
      status: status || 'published'
    });

    await logAdminActivity({
      adminEmail: req.admin?.email,
      action: 'CREATE_SESSION',
      targetType: 'ExaminationSession',
      targetTitle: `${session.sessionName} (${session.academicYear})`
    });

    invalidatePublicCache();
    return res.status(201).json({ success: true, session });
  } catch (err) {
    return next(err);
  }
}

async function updateSession(req, res, next) {
  try {
    const { id } = req.params;
    const { sessionName, academicYear, semester, examinationType, status } = req.body || {};
    const update = {};
    if (sessionName !== undefined) update.sessionName = sessionName;
    if (academicYear !== undefined) update.academicYear = academicYear;
    if (semester !== undefined) update.semester = semester;
    if (examinationType !== undefined) update.examinationType = examinationType;
    if (status !== undefined) update.status = status;

    const session = await ExaminationSession.findByIdAndUpdate(id, update, {
      new: true,
      runValidators: true
    });

    if (!session) {
      return res.status(404).json({ success: false, message: 'Examination session not found.' });
    }

    await logAdminActivity({
      adminEmail: req.admin?.email,
      action: 'UPDATE_SESSION',
      targetType: 'ExaminationSession',
      targetTitle: `${session.sessionName} (${session.academicYear})`,
      details: `Status: ${session.status}`
    });

    invalidatePublicCache();
    return res.json({ success: true, session });
  } catch (err) {
    return next(err);
  }
}

async function deleteSession(req, res, next) {
  try {
    const { id } = req.params;
    const session = await ExaminationSession.findByIdAndDelete(id);
    if (!session) {
      return res.status(404).json({ success: false, message: 'Examination session not found.' });
    }

    await logAdminActivity({
      adminEmail: req.admin?.email,
      action: 'DELETE_SESSION',
      targetType: 'ExaminationSession',
      targetTitle: `${session.sessionName} (${session.academicYear})`
    });

    invalidatePublicCache();
    return res.json({ success: true, message: 'Examination session deleted.' });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listPublicSessions,
  listAdminSessions,
  createSession,
  updateSession,
  deleteSession
};
