const Subject = require('../models/Subject');
const { normalizePaperCode, escapeRegex } = require('../utils/normalize');
const { logAdminActivity } = require('./adminController');

async function listAdminSubjects(req, res, next) {
  try {
    const { q, courseId, semester, examinationType, page = 1, limit = 25 } = req.query;
    const filter = {};
    if (courseId) filter.courseId = courseId;
    if (semester) filter.semester = new RegExp(escapeRegex(semester), 'i');
    if (examinationType) filter.examinationType = new RegExp(escapeRegex(examinationType), 'i');
    if (q) {
      const rx = new RegExp(escapeRegex(q), 'i');
      filter.$or = [{ subjectName: rx }, { paperCode: rx }];
    }

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(100, Math.max(1, Number(limit) || 25));

    const [subjects, total] = await Promise.all([
      Subject.find(filter)
        .populate('courseId', 'courseName courseCode')
        .sort({ updatedAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      Subject.countDocuments(filter)
    ]);

    return res.json({
      success: true,
      subjects,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum) || 1
      }
    });
  } catch (err) {
    return next(err);
  }
}

async function createSubject(req, res, next) {
  try {
    const { subjectName, paperCode, courseId, semester, examinationType, status } = req.body || {};
    if (!subjectName || !paperCode || !courseId || !semester) {
      return res.status(400).json({
        success: false,
        message: 'Subject name, paper code, course, and semester are required.'
      });
    }

    const subject = await Subject.create({
      subjectName: String(subjectName).trim(),
      paperCode: normalizePaperCode(paperCode),
      courseId,
      semester: String(semester).trim(),
      examinationType: String(examinationType || 'Theory').trim(),
      status: status === 'inactive' ? 'inactive' : 'active'
    });

    await subject.populate('courseId', 'courseName courseCode');

    await logAdminActivity({
      adminEmail: req.admin?.email,
      action: 'CREATE_SUBJECT',
      targetType: 'Subject',
      targetTitle: `${subject.paperCode} — ${subject.subjectName}`
    });

    return res.status(201).json({ success: true, subject });
  } catch (err) {
    return next(err);
  }
}

async function updateSubject(req, res, next) {
  try {
    const { id } = req.params;
    const { subjectName, paperCode, courseId, semester, examinationType, status } = req.body || {};

    const update = {};
    if (subjectName !== undefined) update.subjectName = String(subjectName).trim();
    if (paperCode !== undefined) update.paperCode = normalizePaperCode(paperCode);
    if (courseId !== undefined) update.courseId = courseId;
    if (semester !== undefined) update.semester = String(semester).trim();
    if (examinationType !== undefined) update.examinationType = String(examinationType).trim();
    if (status !== undefined) update.status = status;

    const subject = await Subject.findByIdAndUpdate(id, update, {
      new: true,
      runValidators: true
    }).populate('courseId', 'courseName courseCode');

    if (!subject) {
      return res.status(404).json({ success: false, message: 'Subject not found.' });
    }

    await logAdminActivity({
      adminEmail: req.admin?.email,
      action: 'UPDATE_SUBJECT',
      targetType: 'Subject',
      targetTitle: `${subject.paperCode} — ${subject.subjectName}`
    });

    return res.json({ success: true, subject });
  } catch (err) {
    return next(err);
  }
}

async function deleteSubject(req, res, next) {
  try {
    const { id } = req.params;
    const subject = await Subject.findByIdAndDelete(id);
    if (!subject) {
      return res.status(404).json({ success: false, message: 'Subject not found.' });
    }

    await logAdminActivity({
      adminEmail: req.admin?.email,
      action: 'DELETE_SUBJECT',
      targetType: 'Subject',
      targetTitle: `${subject.paperCode} — ${subject.subjectName}`
    });

    return res.json({ success: true, message: 'Subject deleted successfully.' });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listAdminSubjects,
  createSubject,
  updateSubject,
  deleteSubject
};
