const Datesheet = require('../models/Datesheet');
const Course = require('../models/Course');
const Subject = require('../models/Subject');
const Examination = require('../models/Examination');
const ExaminationSession = require('../models/ExaminationSession');
const AdminActivity = require('../models/AdminActivity');

async function logAdminActivity({ adminEmail, action, targetType, targetTitle, details = '' }) {
  try {
    await AdminActivity.create({
      adminEmail: adminEmail || 'admin',
      action,
      targetType,
      targetTitle,
      details
    });
  } catch (err) {
    console.warn('[ActivityLog Warning]', err.message);
  }
}

async function getDashboard(_req, res, next) {
  try {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const [
      totalDatesheets,
      publishedDatesheets,
      totalCourses,
      totalSubjects,
      totalExaminations,
      totalSessions,
      recentUploadsCount,
      recentUploads,
      recentlyUpdated,
      recentActivity
    ] = await Promise.all([
      Datesheet.countDocuments(),
      Datesheet.countDocuments({ status: 'published' }),
      Course.countDocuments(),
      Subject.countDocuments(),
      Examination.countDocuments(),
      ExaminationSession.countDocuments(),
      Datesheet.countDocuments({ createdAt: { $gte: sevenDaysAgo } }),
      Datesheet.find()
        .populate('courseId', 'courseName courseCode')
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),
      Datesheet.find()
        .populate('courseId', 'courseName courseCode')
        .sort({ lastUpdated: -1 })
        .limit(5)
        .lean(),
      AdminActivity.find().sort({ createdAt: -1 }).limit(10).lean()
    ]);

    return res.json({
      success: true,
      stats: {
        totalDatesheets,
        publishedDatesheets,
        totalCourses,
        totalSubjects,
        totalExaminations,
        totalSessions,
        recentUploadsCount
      },
      recentUploads,
      recentlyUpdated,
      recentActivity
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getDashboard,
  logAdminActivity
};
