const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const env = require('../config/env');
const Datesheet = require('../models/Datesheet');
const Examination = require('../models/Examination');
const Subject = require('../models/Subject');
const Course = require('../models/Course');
const { extractDatesheetFromPdf } = require('../services/datesheetParser');
const { validateDatesheetExtraction } = require('../services/datesheetValidator');
const { hasCorruptedDevanagari } = require('../services/hindiOcrService');
const { hasPdfMagicHeader } = require('../middleware/upload');
const { generateDatesheetPdfBuffer } = require('../services/pdfGenerator');
const { getCache, setCache, invalidatePublicCache } = require('../utils/responseCache');
const { logAdminActivity } = require('./adminController');
const {
  normalizePaperCode,
  parseSemesterNumber,
  formatSemesterLabel,
  parseFlexibleDate,
  getDayName,
  normalize12HourTime,
  escapeRegex
} = require('../utils/normalize');

function buildDatesheetFilter(query, publicOnly = true) {
  const filter = {};
  if (publicOnly) {
    filter.status = 'published';
  } else if (query.status) {
    filter.status = query.status;
  }

  if (query.courseId) filter.courseId = query.courseId;
  if (query.semester) {
    const semNum = parseSemesterNumber(query.semester);
    if (semNum) {
      filter.$or = [
        { semestersCovered: semNum },
        { semester: new RegExp(escapeRegex(query.semester), 'i') }
      ];
    } else {
      filter.semester = new RegExp(escapeRegex(query.semester), 'i');
    }
  }
  if (query.examinationSession) {
    filter.examinationSession = new RegExp(escapeRegex(query.examinationSession), 'i');
  }
  if (query.academicYear) filter.academicYear = new RegExp(escapeRegex(query.academicYear), 'i');
  if (query.studentCategory) {
    filter.$and = filter.$and || [];
    filter.$and.push({
      $or: [
        { studentCategory: query.studentCategory },
        { studentCategories: query.studentCategory }
      ]
    });
  }
  if (query.examinationType) {
    filter.examinationType = new RegExp(escapeRegex(query.examinationType), 'i');
  }
  if (query.revisedOnly === 'true') {
    filter.isRevised = true;
  }
  if (query.q) {
    const rx = new RegExp(escapeRegex(query.q), 'i');
    filter.$and = filter.$and || [];
    filter.$and.push({
      $or: [{ title: rx }, { examinationSession: rx }, { semester: rx }, { course: rx }]
    });
  }
  return filter;
}

function sanitizeEntries(rawEntries, context) {
  if (!Array.isArray(rawEntries)) return [];
  const clean = [];
  for (const item of rawEntries) {
    const paperCode = normalizePaperCode(item.paperCode);
    const examDate = parseFlexibleDate(item.examinationDate);
    const description = String(item.description || item.subjectName || '').trim();
    const subject = String(item.subject || context.course || 'COMMERCE').trim();
    const subjectName = description || subject;

    if (!paperCode || !subjectName || !examDate) continue;

    const startTime = normalize12HourTime(
      item.startTime || item.examinationStartTime || '09:30 AM'
    );
    const endTime = normalize12HourTime(
      item.endTime || item.examinationEndTime || '12:30 PM'
    );
    const semNum = parseSemesterNumber(item.semester ?? context.semester) || 1;
    const paperType = String(item.paperType || item.examinationType || context.examinationType || 'Theory').trim();

    clean.push({
      datesheetId: context.datesheetId,
      courseId: context.courseId,
      course: context.course || '',
      examinationSession: context.examinationSession,
      studentCategory: context.studentCategory,
      examinationDate: examDate,
      examinationDay: String(item.examinationDay || '').trim() || getDayName(examDate),
      startTime,
      endTime,
      examinationStartTime: startTime,
      examinationEndTime: endTime,
      session: String(item.session || '').toUpperCase().trim(),
      paperType,
      examinationType: paperType,
      subject,
      subjectName,
      semester: semNum,
      semesterLabel: formatSemesterLabel(semNum),
      paperCode,
      description: description || subjectName,
      sourcePage: Number(item.sourcePage) || 1,
      verificationStatus: ['green', 'yellow', 'red'].includes(item.verificationStatus)
        ? item.verificationStatus
        : 'green',
      validationNotes: Array.isArray(item.validationNotes) ? item.validationNotes : [],
      rawPdfText: String(item.rawPdfText || ''),
      ocrExtractedText: String(item.ocrExtractedText || ''),
      ocrConfidence: item.ocrConfidence !== undefined && item.ocrConfidence !== null
        ? Number(item.ocrConfidence)
        : null
    });
  }
  return clean;
}

async function replaceExaminationsSafely(datesheetId, newEntries) {
  // Pre-validate every new Examination document before touching existing DB records
  const docsToInsert = newEntries.map((entry) => new Examination(entry));
  await Promise.all(docsToInsert.map((doc) => doc.validate()));

  const previousSnapshot = await Examination.find({ datesheetId }).lean();

  try {
    // Attempt MongoDB transaction if running on a replica set / mongos
    const session = await mongoose.startSession();
    try {
      let txSucceeded = false;
      await session.withTransaction(async () => {
        await Examination.deleteMany({ datesheetId }, { session });
        if (newEntries.length > 0) {
          await Examination.insertMany(newEntries, { session });
        }
        txSucceeded = true;
      });
      await session.endSession();
      if (txSucceeded) return;
    } catch (txErr) {
      await session.endSession();
      const msg = String(txErr.message || '');
      const isNonReplicaSet =
        msg.includes('Transaction numbers are only allowed') ||
        msg.includes('replica set') ||
        txErr.code === 20;
      if (!isNonReplicaSet) {
        throw txErr;
      }
    }

    // Standalone / MongoMemoryServer safe replacement with rollback snapshot
    await Examination.deleteMany({ datesheetId });
    if (newEntries.length > 0) {
      await Examination.insertMany(newEntries);
    }
  } catch (err) {
    // Restore previous snapshot if replacement failed mid-way
    try {
      await Examination.deleteMany({ datesheetId });
      if (previousSnapshot.length > 0) {
        await Examination.insertMany(previousSnapshot);
      }
    } catch (rollbackErr) {
      console.error('[Rollback Error]', rollbackErr);
    }
    throw err;
  }
}

async function upsertSubjectsFromEntries(entries, courseId, defaultSemester) {
  if (!Array.isArray(entries) || entries.length === 0) return;

  const dedupOps = new Map();
  for (const entry of entries) {
    const semLabel = entry.semesterLabel || formatSemesterLabel(entry.semester || defaultSemester);
    const dedupKey = `${entry.paperCode}|${courseId}|${semLabel}|${entry.examinationType}`;
    if (dedupOps.has(dedupKey)) continue;
    dedupOps.set(dedupKey, {
      updateOne: {
        filter: {
          paperCode: entry.paperCode,
          courseId,
          semester: semLabel,
          examinationType: entry.examinationType
        },
        update: {
          $setOnInsert: {
            subjectName: entry.description || entry.subjectName,
            paperCode: entry.paperCode,
            courseId,
            semester: semLabel,
            examinationType: entry.examinationType,
            status: 'active'
          }
        },
        upsert: true
      }
    });
  }

  const ops = Array.from(dedupOps.values());
  if (ops.length > 0) {
    await Subject.bulkWrite(ops, { ordered: false });
  }
}

async function getCachedPublishedFacets() {
  const cached = getCache('public:datesheet_facets');
  if (cached) return cached;

  const [aggResult] = await Datesheet.aggregate([
    { $match: { status: 'published' } },
    {
      $group: {
        _id: null,
        sessions: { $addToSet: '$examinationSession' },
        academicYears: { $addToSet: '$academicYear' },
        examinationTypes: { $addToSet: '$examinationType' }
      }
    }
  ]);

  const facets = {
    sessions: (aggResult?.sessions || []).filter(Boolean).sort(),
    academicYears: (aggResult?.academicYears || []).filter(Boolean).sort().reverse(),
    examinationTypes: (aggResult?.examinationTypes || []).filter(Boolean).sort()
  };
  setCache('public:datesheet_facets', facets, 60000);
  return facets;
}

const PUBLIC_DATESHEET_LIST_PROJECTION =
  'title university course courseId scheme semester semestersCovered examinationSession academicYear examinationType studentCategory studentCategories publicationDate lastUpdated status revisionNumber isRevised';

async function listPublicDatesheets(req, res, next) {
  try {
    res.setHeader('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
    const cacheKey = `public:datesheets:${JSON.stringify(req.query || {})}`;
    const cached = getCache(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const { page = 1, limit = 12, sort = 'latest', includeFacets = 'true' } = req.query;
    const filter = buildDatesheetFilter(req.query, true);
    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(50, Math.max(1, Number(limit) || 12));

    const sortSpec = sort === 'revised'
      ? { isRevised: -1, lastUpdated: -1 }
      : { lastUpdated: -1, publicationDate: -1 };

    const needFacets = includeFacets !== 'false';
    const [datesheets, total, facets] = await Promise.all([
      Datesheet.find(filter)
        .select(PUBLIC_DATESHEET_LIST_PROJECTION)
        .populate('courseId', 'courseName courseCode accentColor')
        .sort(sortSpec)
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      Datesheet.countDocuments(filter),
      needFacets
        ? getCachedPublishedFacets()
        : Promise.resolve({ sessions: [], academicYears: [], examinationTypes: [] })
    ]);

    const payload = {
      success: true,
      datesheets,
      facets,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum) || 1
      }
    };
    setCache(cacheKey, payload, 30000);
    return res.json(payload);
  } catch (err) {
    return next(err);
  }
}

async function getPublicDatesheetById(req, res, next) {
  try {
    res.setHeader('Cache-Control', 'public, max-age=20, stale-while-revalidate=90');
    const { id } = req.params;
    const cacheKey = `public:datesheet_detail:${id}`;
    const cached = getCache(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const datesheet = await Datesheet.findOne({ _id: id, status: 'published' })
      .populate('courseId', 'courseName courseCode accentColor')
      .lean();

    if (!datesheet) {
      return res.status(404).json({ success: false, message: 'Published datesheet not found.' });
    }

    const examinations = await Examination.find({ datesheetId: datesheet._id })
      .select('-rawPdfText -ocrExtractedText -validationNotes')
      .sort({ examinationDate: 1, startTime: 1, paperCode: 1 })
      .lean();

    const payload = {
      success: true,
      datesheet,
      examinations
    };
    setCache(cacheKey, payload, 45000);
    return res.json(payload);
  } catch (err) {
    return next(err);
  }
}

function buildSafeContentDisposition(downloadMode, rawName) {
  const cleanName = String(rawName || 'du-datesheet.pdf').replace(/[\r\n"]/g, '').trim() || 'du-datesheet.pdf';
  const ensuredPdf = cleanName.toLowerCase().endsWith('.pdf') ? cleanName : `${cleanName}.pdf`;
  const asciiFallback = ensuredPdf.replace(/[^\x20-\x7E]/g, '_').replace(/_{2,}/g, '_') || 'du-datesheet.pdf';
  const encoded = encodeURIComponent(ensuredPdf);
  return `${downloadMode ? 'attachment' : 'inline'}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

async function downloadDatesheetPdf(req, res, next) {
  try {
    const { id } = req.params;
    const datesheet = await Datesheet.findById(id)
      .populate('courseId', 'courseName courseCode')
      .lean();
    if (!datesheet) {
      return res.status(404).json({ success: false, message: 'Datesheet not found.' });
    }
    if (datesheet.status !== 'published' && !req.admin) {
      return res.status(404).json({ success: false, message: 'Published datesheet not found.' });
    }

    const downloadMode = req.query.download === 'true';
    const forceGenerated = req.query.generated === 'true';
    const fileName = path.basename(datesheet.originalPdfUrl || '');
    const filePath = fileName ? path.join(env.datesheetsUploadDir, fileName) : '';
    const hasValidOriginal =
      !forceGenerated &&
      Boolean(filePath) &&
      fs.existsSync(filePath) &&
      fs.statSync(filePath).size > 0 &&
      (await hasPdfMagicHeader(filePath));

    const displayFilename = datesheet.originalPdfName || fileName || `${datesheet.title || 'du-datesheet'}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', buildSafeContentDisposition(downloadMode, displayFilename));

    if (hasValidOriginal) {
      return res.sendFile(filePath);
    }

    // Fallback for ephemeral filesystems (e.g. Render restarts) or DB-created schedules:
    // render the complete official DU datesheet PDF directly from verified MongoDB records.
    const examinations = await Examination.find({ datesheetId: datesheet._id })
      .sort({ examinationDate: 1, startTime: 1, paperCode: 1 })
      .lean();

    const pdfBuffer = await generateDatesheetPdfBuffer(datesheet, examinations);
    if (!Buffer.isBuffer(pdfBuffer) || pdfBuffer.length === 0) {
      return res.status(500).json({ success: false, message: 'Failed to generate datesheet PDF.' });
    }

    res.setHeader('Content-Length', pdfBuffer.length);
    return res.send(pdfBuffer);
  } catch (err) {
    return next(err);
  }
}

async function extractDatesheetPdfPreview(req, res, next) {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'Please upload a valid PDF file.'
      });
    }

    const validHeader = await hasPdfMagicHeader(req.file.path);
    if (!validHeader) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({
        success: false,
        message: 'Please upload a valid PDF file.'
      });
    }

    let extraction;
    try {
      extraction = await extractDatesheetFromPdf(req.file.path);
    } catch (_extractErr) {
      fs.unlink(req.file.path, () => {});
      return res.status(422).json({
        success: false,
        message: 'Unable to extract the datesheet. Please check the PDF.'
      });
    }

    // Match extracted course name to an existing Course record if available
    const activeCourses = await Course.find({ status: 'active' }).lean();
    let suggestedCourseId = '';
    if (extraction.metadata?.course) {
      const lower = extraction.metadata.course.toLowerCase();
      const matched = activeCourses.find((c) => {
        const nameLower = c.courseName.toLowerCase();
        if (lower.includes('b.com') && lower.includes('prog') && nameLower.includes('b.com') && nameLower.includes('prog')) {
          return true;
        }
        if (lower.includes('b.com') && lower.includes('hon') && nameLower.includes('b.com') && nameLower.includes('hon')) {
          return true;
        }
        if (lower.includes('b.a') && lower.includes('prog') && nameLower.includes('b.a') && nameLower.includes('prog')) {
          return true;
        }
        if (lower.includes('b.a') && lower.includes('hon') && nameLower.includes('b.a') && nameLower.includes('hon')) {
          return true;
        }
        if (lower.includes('b.sc') && nameLower.includes('b.sc')) {
          return true;
        }
        return nameLower === lower;
      });
      if (matched) suggestedCourseId = String(matched._id);
    }

    return res.json({
      success: true,
      originalPdfUrl: `/uploads/datesheets/${req.file.filename}`,
      originalPdfName: req.file.originalname,
      strategy: extraction.strategy,
      numPages: extraction.numPages,
      metadata: {
        ...extraction.metadata,
        suggestedCourseId
      },
      groups: extraction.groups,
      entries: extraction.entries,
      documentNotes: extraction.documentNotes,
      validationReport: extraction.validationReport,
      warnings: extraction.warnings,
      rawTextPreview: extraction.rawText.slice(0, 8000)
    });
  } catch (err) {
    return next(err);
  }
}

async function createDatesheet(req, res, next) {
  try {
    const body = req.body || {};
    let parsedEntries = [];
    if (typeof body.entries === 'string') {
      try {
        parsedEntries = JSON.parse(body.entries);
      } catch (_e) {
        return res.status(400).json({ success: false, message: 'Invalid entries JSON format.' });
      }
    } else if (Array.isArray(body.entries)) {
      parsedEntries = body.entries;
    }

    let documentNotes = [];
    if (typeof body.documentNotes === 'string') {
      try {
        documentNotes = JSON.parse(body.documentNotes);
      } catch (_e) {
        documentNotes = body.documentNotes ? [body.documentNotes] : [];
      }
    } else if (Array.isArray(body.documentNotes)) {
      documentNotes = body.documentNotes;
    }

    let semestersCovered = [];
    if (typeof body.semestersCovered === 'string') {
      try {
        semestersCovered = JSON.parse(body.semestersCovered);
      } catch (_e) {
        semestersCovered = body.semestersCovered
          .split(',')
          .map((x) => parseSemesterNumber(x))
          .filter(Boolean);
      }
    } else if (Array.isArray(body.semestersCovered)) {
      semestersCovered = body.semestersCovered.map((x) => parseSemesterNumber(x)).filter(Boolean);
    }

    let studentCategories = [];
    if (typeof body.studentCategories === 'string') {
      try {
        studentCategories = JSON.parse(body.studentCategories);
      } catch (_e) {
        studentCategories = body.studentCategories.split(',').map((s) => s.trim()).filter(Boolean);
      }
    } else if (Array.isArray(body.studentCategories)) {
      studentCategories = body.studentCategories;
    }

    let originalPdfUrl = body.originalPdfUrl || '';
    let originalPdfName = body.originalPdfName || '';
    let extractionSummary = body.extractionSummary || undefined;

    if (req.file) {
      originalPdfUrl = `/uploads/datesheets/${req.file.filename}`;
      originalPdfName = req.file.originalname;
      if (parsedEntries.length === 0) {
        const extraction = await extractDatesheetFromPdf(req.file.path);
        parsedEntries = extraction.entries;
        if (documentNotes.length === 0) documentNotes = extraction.documentNotes;
        if (semestersCovered.length === 0) semestersCovered = extraction.metadata.semestersCovered;
        if (studentCategories.length === 0) studentCategories = extraction.metadata.studentCategories;
        extractionSummary = extraction.validationReport;
      }
    }

    if (
      !body.title ||
      !body.courseId ||
      !body.semester ||
      !body.examinationSession ||
      !body.academicYear ||
      !body.examinationType ||
      !body.studentCategory ||
      !originalPdfUrl
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Title, course, semester, examination session, academic year, examination type, student category, and official PDF are required.'
      });
    }

    if (semestersCovered.length === 0) {
      const fromEntries = Array.from(
        new Set(parsedEntries.map((e) => parseSemesterNumber(e.semester)).filter(Boolean))
      ).sort((a, b) => a - b);
      if (fromEntries.length > 0) {
        semestersCovered = fromEntries;
      } else {
        const singleSem = parseSemesterNumber(body.semester);
        if (singleSem) semestersCovered = [singleSem];
      }
    }

    if (studentCategories.length === 0 && body.studentCategory) {
      studentCategories = [body.studentCategory];
    }

    const courseDoc = await Course.findById(body.courseId).lean();
    const courseDisplay = String(body.course || courseDoc?.courseName || '').trim();

    const pubDate = parseFlexibleDate(body.publicationDate) || new Date();
    const isVerified = body.verified === true || body.verified === 'true';
    const requestedStatus = body.status === 'published' && isVerified ? 'published' : 'draft';

    // Re-run validation on submitted entries before persistence
    const revalidated = validateDatesheetExtraction({
      entries: parsedEntries.map((e) => ({
        ...e,
        semester: parseSemesterNumber(e.semester ?? body.semester)
      }))
    });

    if (
      requestedStatus === 'published' &&
      revalidated.entries.some(
        (e) => hasCorruptedDevanagari(e.description) || hasCorruptedDevanagari(e.subject)
      )
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Cannot publish datesheet with corrupted or unreadable Hindi text. Please verify and correct flagged entries before publishing.'
      });
    }

    const datesheet = await Datesheet.create({
      title: String(body.title).trim(),
      university: String(body.university || 'University of Delhi').trim(),
      course: courseDisplay,
      courseId: body.courseId,
      scheme: String(body.scheme || '').trim(),
      semester: String(body.semester).trim(),
      semestersCovered,
      examinationSession: String(body.examinationSession).trim(),
      academicYear: String(body.academicYear).trim(),
      examinationType: String(body.examinationType).trim(),
      studentCategory: body.studentCategory,
      studentCategories,
      documentType: String(body.documentType || 'Official Examination Datesheet').trim(),
      documentNotes,
      originalPdfUrl,
      originalPdfName: originalPdfName || path.basename(originalPdfUrl),
      publicationDate: pubDate,
      lastUpdated: new Date(),
      status: requestedStatus,
      revisionNumber: 1,
      isRevised: false,
      extractionStatus: isVerified ? 'verified' : 'extracted',
      extractionSummary: extractionSummary || revalidated.report,
      revisionHistory: [
        {
          revisionNumber: 1,
          originalPdfUrl,
          originalPdfName: originalPdfName || path.basename(originalPdfUrl),
          updatedAt: new Date(),
          note: 'Initial upload',
          updatedBy: req.admin?.email || 'admin'
        }
      ]
    });

    const cleanEntries = sanitizeEntries(revalidated.entries, {
      datesheetId: datesheet._id,
      courseId: datesheet.courseId,
      course: datesheet.course,
      semester: datesheet.semester,
      examinationSession: datesheet.examinationSession,
      studentCategory: datesheet.studentCategory,
      examinationType: datesheet.examinationType
    });

    if (cleanEntries.length > 0) {
      await replaceExaminationsSafely(datesheet._id, cleanEntries);
      await upsertSubjectsFromEntries(cleanEntries, datesheet.courseId, datesheet.semester);
    }

    await datesheet.populate('courseId', 'courseName courseCode');

    await logAdminActivity({
      adminEmail: req.admin?.email,
      action: 'UPLOAD_DATESHEET',
      targetType: 'Datesheet',
      targetTitle: datesheet.title,
      details: `${cleanEntries.length} paper(s), status: ${datesheet.status}`
    });

    invalidatePublicCache();
    return res.status(201).json({
      success: true,
      datesheet,
      examinationsCount: cleanEntries.length
    });
  } catch (err) {
    return next(err);
  }
}

async function listAdminDatesheets(req, res, next) {
  try {
    const { page = 1, limit = 15 } = req.query;
    const filter = buildDatesheetFilter(req.query, false);
    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(100, Math.max(1, Number(limit) || 15));

    const [datesheets, total] = await Promise.all([
      Datesheet.find(filter)
        .populate('courseId', 'courseName courseCode')
        .sort({ lastUpdated: -1, createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      Datesheet.countDocuments(filter)
    ]);

    const dsIds = datesheets.map((d) => d._id);
    const examCounts = dsIds.length > 0
      ? await Examination.aggregate([
          { $match: { datesheetId: { $in: dsIds } } },
          { $group: { _id: '$datesheetId', count: { $sum: 1 } } }
        ])
      : [];
    const countMap = new Map(examCounts.map((e) => [String(e._id), e.count]));

    const enriched = datesheets.map((d) => ({
      ...d,
      paperCount: countMap.get(String(d._id)) || 0
    }));

    return res.json({
      success: true,
      datesheets: enriched,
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

async function getAdminDatesheetById(req, res, next) {
  try {
    const { id } = req.params;
    const datesheet = await Datesheet.findById(id)
      .populate('courseId', 'courseName courseCode')
      .lean();
    if (!datesheet) {
      return res.status(404).json({ success: false, message: 'Datesheet not found.' });
    }

    const examinations = await Examination.find({ datesheetId: datesheet._id })
      .sort({ examinationDate: 1, startTime: 1, paperCode: 1 })
      .lean();

    return res.json({ success: true, datesheet, examinations });
  } catch (err) {
    return next(err);
  }
}

async function updateDatesheet(req, res, next) {
  try {
    const { id } = req.params;
    const existing = await Datesheet.findById(id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Datesheet not found.' });
    }

    const body = req.body || {};
    let isRevisionBump = false;

    if (body.title !== undefined) existing.title = String(body.title).trim();
    if (body.university !== undefined) existing.university = String(body.university).trim();
    if (body.course !== undefined) existing.course = String(body.course).trim();
    if (body.courseId !== undefined) existing.courseId = body.courseId;
    if (body.scheme !== undefined) existing.scheme = String(body.scheme).trim();
    if (body.semester !== undefined) existing.semester = String(body.semester).trim();
    if (Array.isArray(body.semestersCovered)) {
      existing.semestersCovered = body.semestersCovered.map((x) => parseSemesterNumber(x)).filter(Boolean);
    }
    if (body.examinationSession !== undefined) {
      existing.examinationSession = String(body.examinationSession).trim();
    }
    if (body.academicYear !== undefined) existing.academicYear = String(body.academicYear).trim();
    if (body.examinationType !== undefined) existing.examinationType = String(body.examinationType).trim();
    if (body.studentCategory !== undefined) existing.studentCategory = body.studentCategory;
    if (Array.isArray(body.studentCategories)) {
      existing.studentCategories = body.studentCategories;
    }
    if (Array.isArray(body.documentNotes)) {
      existing.documentNotes = body.documentNotes;
    }
    if (body.publicationDate !== undefined) {
      const parsedPub = parseFlexibleDate(body.publicationDate);
      if (parsedPub) existing.publicationDate = parsedPub;
    }
    if (body.status !== undefined && ['draft', 'published', 'archived'].includes(body.status)) {
      existing.status = body.status;
      if (body.status === 'published') existing.extractionStatus = 'verified';
    }

    const incomingPdfUrl = req.file
      ? `/uploads/datesheets/${req.file.filename}`
      : (body.originalPdfUrl && body.originalPdfUrl !== existing.originalPdfUrl
          ? body.originalPdfUrl
          : null);

    if (incomingPdfUrl) {
      const incomingPdfName = req.file
        ? req.file.originalname
        : (body.originalPdfName || path.basename(incomingPdfUrl));

      existing.revisionNumber = (existing.revisionNumber || 1) + 1;
      existing.isRevised = true;
      existing.originalPdfUrl = incomingPdfUrl;
      existing.originalPdfName = incomingPdfName;
      existing.revisionHistory.push({
        revisionNumber: existing.revisionNumber,
        originalPdfUrl: incomingPdfUrl,
        originalPdfName: incomingPdfName,
        updatedAt: new Date(),
        note: body.revisionNote || 'PDF replaced & entries updated',
        updatedBy: req.admin?.email || 'admin'
      });
      isRevisionBump = true;
    } else if (body.markRevised === true || body.markRevised === 'true') {
      existing.revisionNumber = (existing.revisionNumber || 1) + 1;
      existing.isRevised = true;
      existing.revisionHistory.push({
        revisionNumber: existing.revisionNumber,
        originalPdfUrl: existing.originalPdfUrl,
        originalPdfName: existing.originalPdfName,
        updatedAt: new Date(),
        note: body.revisionNote || 'Schedule entries revised',
        updatedBy: req.admin?.email || 'admin'
      });
      isRevisionBump = true;
    }

    let parsedEntries = null;
    if (typeof body.entries === 'string') {
      try {
        parsedEntries = JSON.parse(body.entries);
      } catch (_e) {
        return res.status(400).json({ success: false, message: 'Invalid entries JSON.' });
      }
    } else if (Array.isArray(body.entries)) {
      parsedEntries = body.entries;
    }

    if (Array.isArray(parsedEntries)) {
      const cleanEntries = sanitizeEntries(parsedEntries, {
        datesheetId: existing._id,
        courseId: existing.courseId,
        course: existing.course,
        semester: existing.semester,
        examinationSession: existing.examinationSession,
        studentCategory: existing.studentCategory,
        examinationType: existing.examinationType
      });

      await replaceExaminationsSafely(existing._id, cleanEntries);
      if (cleanEntries.length > 0) {
        await upsertSubjectsFromEntries(cleanEntries, existing.courseId, existing.semester);
      }
    }

    existing.lastUpdated = new Date();
    await existing.save();
    await existing.populate('courseId', 'courseName courseCode');

    await logAdminActivity({
      adminEmail: req.admin?.email,
      action: isRevisionBump ? 'REVISE_DATESHEET' : 'UPDATE_DATESHEET',
      targetType: 'Datesheet',
      targetTitle: existing.title,
      details: `Revision #${existing.revisionNumber}`
    });

    invalidatePublicCache();
    return res.json({ success: true, datesheet: existing });
  } catch (err) {
    return next(err);
  }
}

async function publishDatesheet(req, res, next) {
  try {
    const { id } = req.params;
    const targetStatus = req.body?.status === 'draft' ? 'draft' : 'published';

    if (targetStatus === 'published') {
      const examCount = await Examination.countDocuments({ datesheetId: id });
      if (examCount === 0) {
        return res.status(400).json({
          success: false,
          message: 'Cannot publish a datesheet without verified examination entries.'
        });
      }
    }

    const datesheet = await Datesheet.findByIdAndUpdate(
      id,
      {
        status: targetStatus,
        extractionStatus: targetStatus === 'published' ? 'verified' : 'extracted',
        lastUpdated: new Date()
      },
      { new: true }
    ).populate('courseId', 'courseName courseCode');

    if (!datesheet) {
      return res.status(404).json({ success: false, message: 'Datesheet not found.' });
    }

    await logAdminActivity({
      adminEmail: req.admin?.email,
      action: targetStatus === 'published' ? 'PUBLISH_DATESHEET' : 'UNPUBLISH_DATESHEET',
      targetType: 'Datesheet',
      targetTitle: datesheet.title
    });

    invalidatePublicCache();
    return res.json({ success: true, datesheet });
  } catch (err) {
    return next(err);
  }
}

async function deleteDatesheet(req, res, next) {
  try {
    const { id } = req.params;
    const datesheet = await Datesheet.findByIdAndDelete(id);
    if (!datesheet) {
      return res.status(404).json({ success: false, message: 'Datesheet not found.' });
    }

    await Examination.deleteMany({ datesheetId: id });

    await logAdminActivity({
      adminEmail: req.admin?.email,
      action: 'DELETE_DATESHEET',
      targetType: 'Datesheet',
      targetTitle: datesheet.title
    });

    invalidatePublicCache();
    return res.json({ success: true, message: 'Datesheet and linked examinations deleted.' });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listPublicDatesheets,
  getPublicDatesheetById,
  downloadDatesheetPdf,
  extractDatesheetPdfPreview,
  createDatesheet,
  listAdminDatesheets,
  getAdminDatesheetById,
  updateDatesheet,
  publishDatesheet,
  deleteDatesheet
};
