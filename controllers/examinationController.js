const Datesheet = require('../models/Datesheet');
const Examination = require('../models/Examination');
const { getCache, setCache } = require('../utils/responseCache');
const { normalizePaperCode, escapeRegex } = require('../utils/normalize');

async function searchExaminations(req, res, next) {
  try {
    res.setHeader('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
    const cacheKey = `public:search:${JSON.stringify(req.query || {})}`;
    const cached = getCache(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const {
      q,
      subjectName,
      paperCode,
      courseId,
      semester,
      examinationSession,
      page = 1,
      limit = 20
    } = req.query;

    const dsFilter = { status: 'published' };
    if (courseId) dsFilter.courseId = courseId;
    if (semester) dsFilter.semester = new RegExp(escapeRegex(semester), 'i');
    if (examinationSession) {
      dsFilter.examinationSession = new RegExp(escapeRegex(examinationSession), 'i');
    }

    const publishedDatesheets = await Datesheet.find(dsFilter)
      .select('_id title studentCategory isRevised revisionNumber lastUpdated originalPdfUrl courseId examinationSession')
      .populate('courseId', 'courseName courseCode accentColor')
      .lean();

    if (publishedDatesheets.length === 0) {
      const emptyPayload = {
        success: true,
        examinations: [],
        datesheets: [],
        pagination: { page: 1, limit: 20, total: 0, totalPages: 1 }
      };
      setCache(cacheKey, emptyPayload, 20000);
      return res.json(emptyPayload);
    }

    const dsMap = new Map(publishedDatesheets.map((d) => [String(d._id), d]));
    const dsIds = publishedDatesheets.map((d) => d._id);

    const examFilter = { datesheetId: { $in: dsIds } };
    const andClauses = [];

    if (paperCode) {
      andClauses.push({ paperCode: new RegExp(escapeRegex(normalizePaperCode(paperCode)), 'i') });
    }
    if (subjectName) {
      andClauses.push({ subjectName: new RegExp(escapeRegex(subjectName), 'i') });
    }
    if (q) {
      const rx = new RegExp(escapeRegex(q), 'i');
      andClauses.push({ $or: [{ subjectName: rx }, { paperCode: rx }] });
    }

    if (andClauses.length > 0) {
      examFilter.$and = andClauses;
    }

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(50, Math.max(1, Number(limit) || 20));

    const [examinations, total] = await Promise.all([
      Examination.find(examFilter)
        .select('-rawPdfText -ocrExtractedText -validationNotes')
        .sort({ examinationDate: 1, examinationStartTime: 1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      Examination.countDocuments(examFilter)
    ]);

    const enrichedExams = examinations.map((exam) => {
      const ds = dsMap.get(String(exam.datesheetId));
      return {
        ...exam,
        course: ds?.courseId || null,
        datesheet: ds
          ? {
              _id: ds._id,
              title: ds.title,
              studentCategory: ds.studentCategory,
              isRevised: ds.isRevised,
              revisionNumber: ds.revisionNumber,
              lastUpdated: ds.lastUpdated,
              originalPdfUrl: ds.originalPdfUrl
            }
          : null
      };
    });

    // Also include matching datesheets when q matches datesheet title/session
    let matchingDatesheets = publishedDatesheets;
    if (q) {
      const qLower = String(q).toLowerCase();
      const matchedDsIds = new Set(enrichedExams.map((e) => String(e.datesheetId)));
      matchingDatesheets = publishedDatesheets.filter(
        (d) =>
          matchedDsIds.has(String(d._id)) ||
          d.title.toLowerCase().includes(qLower) ||
          d.examinationSession.toLowerCase().includes(qLower) ||
          (d.courseId?.courseName || '').toLowerCase().includes(qLower)
      );
    }

    const responsePayload = {
      success: true,
      examinations: enrichedExams,
      datesheets: matchingDatesheets.slice(0, 8),
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum) || 1
      }
    };
    setCache(cacheKey, responsePayload, 20000);
    return res.json(responsePayload);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  searchExaminations
};
