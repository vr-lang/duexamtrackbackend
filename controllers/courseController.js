const Course = require('../models/Course');
const Datesheet = require('../models/Datesheet');
const { getCache, setCache, invalidatePublicCache } = require('../utils/responseCache');
const { logAdminActivity } = require('./adminController');

async function listPublicCourses(_req, res, next) {
  try {
    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
    const cached = getCache('public:courses');
    if (cached) {
      return res.json(cached);
    }

    const [courses, counts] = await Promise.all([
      Course.find({ status: 'active' })
        .select('courseName courseCode description categoryGroup accentColor status createdAt')
        .sort({ createdAt: 1 })
        .lean(),
      Datesheet.aggregate([
        { $match: { status: 'published' } },
        { $group: { _id: '$courseId', count: { $sum: 1 } } }
      ])
    ]);

    const countMap = new Map(counts.map((c) => [String(c._id), c.count]));
    const enriched = courses.map((course) => ({
      ...course,
      publishedDatesheetCount: countMap.get(String(course._id)) || 0
    }));

    const payload = { success: true, courses: enriched };
    setCache('public:courses', payload, 60000);
    return res.json(payload);
  } catch (err) {
    return next(err);
  }
}

async function listAdminCourses(_req, res, next) {
  try {
    const [courses, counts] = await Promise.all([
      Course.find().sort({ createdAt: 1 }).lean(),
      Datesheet.aggregate([{ $group: { _id: '$courseId', count: { $sum: 1 } } }])
    ]);
    const countMap = new Map(counts.map((c) => [String(c._id), c.count]));
    const enriched = courses.map((course) => ({
      ...course,
      datesheetCount: countMap.get(String(course._id)) || 0
    }));

    return res.json({ success: true, courses: enriched });
  } catch (err) {
    return next(err);
  }
}

async function createCourse(req, res, next) {
  try {
    const { courseName, courseCode, description, categoryGroup, accentColor, status } = req.body || {};
    if (!courseName || !courseCode) {
      return res.status(400).json({
        success: false,
        message: 'Course name and course code are required.'
      });
    }

    const course = await Course.create({
      courseName,
      courseCode,
      description: description || '',
      categoryGroup: categoryGroup || 'Undergraduate',
      accentColor: accentColor || '#FFD426',
      status: status === 'inactive' ? 'inactive' : 'active'
    });

    await logAdminActivity({
      adminEmail: req.admin?.email,
      action: 'CREATE_COURSE',
      targetType: 'Course',
      targetTitle: course.courseName,
      details: `Code: ${course.courseCode}`
    });

    invalidatePublicCache();
    return res.status(201).json({ success: true, course });
  } catch (err) {
    return next(err);
  }
}

async function updateCourse(req, res, next) {
  try {
    const { id } = req.params;
    const { courseName, courseCode, description, categoryGroup, accentColor, status } = req.body || {};

    const update = {};
    if (courseName !== undefined) update.courseName = courseName;
    if (courseCode !== undefined) update.courseCode = courseCode;
    if (description !== undefined) update.description = description;
    if (categoryGroup !== undefined) update.categoryGroup = categoryGroup;
    if (accentColor !== undefined) update.accentColor = accentColor;
    if (status !== undefined) update.status = status;

    const course = await Course.findByIdAndUpdate(id, update, {
      new: true,
      runValidators: true
    });

    if (!course) {
      return res.status(404).json({ success: false, message: 'Course not found.' });
    }

    await logAdminActivity({
      adminEmail: req.admin?.email,
      action: 'UPDATE_COURSE',
      targetType: 'Course',
      targetTitle: course.courseName,
      details: `Status: ${course.status}`
    });

    invalidatePublicCache();
    return res.json({ success: true, course });
  } catch (err) {
    return next(err);
  }
}

async function deleteCourse(req, res, next) {
  try {
    const { id } = req.params;
    const linkedDatesheets = await Datesheet.countDocuments({ courseId: id });
    if (linkedDatesheets > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete course with ${linkedDatesheets} linked datesheet(s). Deactivate it or remove linked datesheets first.`
      });
    }

    const course = await Course.findByIdAndDelete(id);
    if (!course) {
      return res.status(404).json({ success: false, message: 'Course not found.' });
    }

    await logAdminActivity({
      adminEmail: req.admin?.email,
      action: 'DELETE_COURSE',
      targetType: 'Course',
      targetTitle: course.courseName
    });

    invalidatePublicCache();
    return res.json({ success: true, message: 'Course deleted successfully.' });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listPublicCourses,
  listAdminCourses,
  createCourse,
  updateCourse,
  deleteCourse
};
