const Datesheet = require('../models/Datesheet');
const Examination = require('../models/Examination');
const Course = require('../models/Course');
const {
  normalizePaperCode,
  parseSemesterNumber,
  sessionsMatch
} = require('../utils/normalize');

const UNMATCHED_MESSAGE =
  'EXAM DATE NOT FOUND – PLEASE CHECK WITH THE OFFICIAL DU DATE SHEET.';

function computeExamStatus(examDate, now = new Date()) {
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const d = new Date(examDate);
  const examUtc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

  if (examUtc < todayUtc) return 'Completed';
  if (examUtc === todayUtc) return 'Today';
  return 'Upcoming';
}

function datesheetCoversSemester(ds, semNum) {
  if (!semNum) return true;
  if (Array.isArray(ds.semestersCovered) && ds.semestersCovered.length > 0) {
    if (ds.semestersCovered.includes(semNum)) return true;
  }
  const dsSingleSem = parseSemesterNumber(ds.semester);
  return dsSingleSem === semNum;
}

function paperTypeCompatible(admitPaperType, examPaperType) {
  if (!admitPaperType || !examPaperType) return true;
  const a = String(admitPaperType).toUpperCase().trim();
  const b = String(examPaperType).toUpperCase().trim();
  if (a === b) return true;
  if (a === 'DSC' && b.includes('DISCIPLINE SPECIFIC CORE')) return true;
  if (a === 'DSE' && b.includes('DISCIPLINE SPECIFIC ELECTIVE')) return true;
  if (a === 'SEC' && b.includes('SKILL ENHANCEMENT')) return true;
  if ((a === 'GE' || a === 'GEL') && b.includes('GENERIC ELECTIVE')) return true;
  if ((a === 'AEC' || a === 'AECC') && b.includes('ABILITY ENHANCEMENT')) return true;
  if (a === 'VAC' && b.includes('VALUE ADDITION')) return true;
  return false;
}

const COMMON_POOL_PAPER_TYPES = new Set(['SEC', 'GE', 'GEL', 'AEC', 'AECC', 'VAC']);

function isCommonPoolDatesheet(ds, admitPaperType) {
  const dsText = `${ds.title || ''} ${ds.course || ''} ${ds.courseId?.courseName || ''} ${ds.courseId?.courseCode || ''}`.toUpperCase();
  if (ds.courseId?.courseCode === 'OTHER-DU') return true;
  if (/\b(GENERIC ELECTIVE|SKILL ENHANCEMENT|SKILL BASED|ABILITY ENHANCEMENT|VALUE ADDITION|\bGE\b|\bSEC\b|\bAEC\b|\bVAC\b)\b/.test(dsText)) {
    return true;
  }
  if (admitPaperType && COMMON_POOL_PAPER_TYPES.has(admitPaperType)) {
    return dsText.includes(admitPaperType);
  }
  return false;
}

function datesheetAllowsCourse(ds, courseId, paperType) {
  if (!courseId) return true;
  if (String(ds.courseId?._id || ds.courseId) === String(courseId)) return true;
  if (COMMON_POOL_PAPER_TYPES.has(paperType) && isCommonPoolDatesheet(ds, paperType)) {
    return true;
  }
  return false;
}

async function matchPapersToDatesheets({
  courseId,
  semester,
  examinationSession,
  studentCategory,
  papers,
  subjects
}) {
  const inputList = Array.isArray(papers) && papers.length > 0 ? papers : (subjects || []);
  const fallbackMainSem = parseSemesterNumber(semester);

  // Deduplicate input papers by paperCode while preserving per-paper semester & paperType
  const cleanedPapers = [];
  const seenCodes = new Set();
  for (let i = 0; i < inputList.length; i += 1) {
    const item = inputList[i];
    const code = normalizePaperCode(item.paperCode);
    if (!code || seenCodes.has(code)) continue;
    seenCodes.add(code);

    const paperSem = parseSemesterNumber(item.semester ?? item.paperTerm) ?? fallbackMainSem;
    cleanedPapers.push({
      serialNumber: item.serialNumber || i + 1,
      paperCode: code,
      paperName: String(item.paperName || item.subjectName || '').trim() || `Paper ${code}`,
      semester: paperSem,
      paperTerm: item.paperTerm || (paperSem ? `${paperSem} SEMESTER` : ''),
      paperType: String(item.paperType || '').toUpperCase().trim()
    });
  }

  const hasCommonPoolPaper = cleanedPapers.some((p) =>
    COMMON_POOL_PAPER_TYPES.has(p.paperType)
  );

  // Scope published datesheets by normalized session and studentCategory (course filtering is applied per paper so GE/SEC/AEC/VAC can match common DU datesheets)
  const dsQuery = { status: 'published' };
  if (courseId && !hasCommonPoolPaper) {
    dsQuery.courseId = courseId;
  }
  if (studentCategory) {
    const catUpper = String(studentCategory).trim();
    const normalizedCat =
      catUpper.toUpperCase() === 'REGULAR'
        ? 'Regular'
        : catUpper.toUpperCase() === 'SOL'
        ? 'SOL'
        : catUpper.toUpperCase() === 'NCWEB'
        ? 'NCWEB'
        : catUpper;
    dsQuery.$or = [
      { studentCategory: normalizedCat },
      { studentCategories: normalizedCat }
    ];
  }

  const allPublishedDatesheets = await Datesheet.find(dsQuery)
    .select('_id title course courseId scheme semester semestersCovered examinationSession studentCategory studentCategories revisionNumber lastUpdated')
    .populate('courseId', 'courseName courseCode')
    .sort({ lastUpdated: -1, revisionNumber: -1 })
    .lean();

  // Filter by normalized examination session (e.g., "Nov-Dec 2026" <-> "December 2026")
  const sessionFilteredDatesheets = allPublishedDatesheets.filter((ds) =>
    sessionsMatch(examinationSession, ds.examinationSession)
  );

  const datesheetMap = new Map(sessionFilteredDatesheets.map((ds) => [String(ds._id), ds]));
  const datesheetIds = sessionFilteredDatesheets.map((ds) => ds._id);
  const allCodes = cleanedPapers.map((p) => p.paperCode);

  let candidateExams = [];
  if (datesheetIds.length > 0 && allCodes.length > 0) {
    candidateExams = await Examination.find({
      datesheetId: { $in: datesheetIds },
      paperCode: { $in: allCodes }
    })
      .select('-rawPdfText -ocrExtractedText -validationNotes')
      .sort({ examinationDate: 1, startTime: 1 })
      .lean();
  }

  // Group candidate examinations by paperCode
  const examsByCode = new Map();
  for (const exam of candidateExams) {
    const code = normalizePaperCode(exam.paperCode);
    if (!examsByCode.has(code)) examsByCode.set(code, []);
    examsByCode.get(code).push(exam);
  }

  const now = new Date();
  const matchedPapers = [];
  const unmatchedPapers = [];
  const sourceDatesheetMap = new Map();

  for (const paper of cleanedPapers) {
    const rawCandidates = examsByCode.get(paper.paperCode) || [];

    // Filter strictly by course (allowing common GE/SEC/AEC/VAC pool datesheets), paper's own semester, and parent datesheet covering that semester
    let filtered = rawCandidates
      .map((exam) => ({
        exam,
        ds: datesheetMap.get(String(exam.datesheetId))
      }))
      .filter(({ exam, ds }) => {
        if (!ds) return false;
        if (!datesheetAllowsCourse(ds, courseId, paper.paperType)) return false;
        if (paper.semester) {
          if (!datesheetCoversSemester(ds, paper.semester)) return false;
          if (exam.semester && Number(exam.semester) !== Number(paper.semester)) return false;
        }
        return true;
      });

    // If paperType is provided and narrows multiple candidates cleanly, prefer compatible paper types
    if (filtered.length > 1 && paper.paperType) {
      const typeMatched = filtered.filter(({ exam }) =>
        paperTypeCompatible(paper.paperType, exam.paperType || exam.examinationType)
      );
      if (typeMatched.length > 0) {
        filtered = typeMatched;
      }
    }

    if (filtered.length === 0) {
      unmatchedPapers.push({
        serialNumber: paper.serialNumber,
        paperCode: paper.paperCode,
        subjectName: paper.paperName,
        paperName: paper.paperName,
        semester: paper.semester,
        paperTerm: paper.paperTerm,
        paperType: paper.paperType,
        message: UNMATCHED_MESSAGE
      });
      continue;
    }

    // Sort by datesheet recency
    filtered.sort((a, b) => {
      const tDiff = new Date(b.ds.lastUpdated).getTime() - new Date(a.ds.lastUpdated).getTime();
      if (tDiff !== 0) return tDiff;
      return (b.ds.revisionNumber || 1) - (a.ds.revisionNumber || 1);
    });

    // Detect conflicting schedules across distinct active published datesheets
    const uniqueSchedules = new Map();
    for (const item of filtered) {
      const startT = item.exam.startTime || item.exam.examinationStartTime;
      const endT = item.exam.endTime || item.exam.examinationEndTime;
      const sig = `${new Date(item.exam.examinationDate).toISOString().slice(0, 10)}|${startT}|${endT}`;
      if (!uniqueSchedules.has(sig)) {
        uniqueSchedules.set(sig, item);
      }
    }

    const hasConflict = uniqueSchedules.size > 1;
    const primary = filtered[0];
    const ds = primary.ds;

    sourceDatesheetMap.set(String(ds._id), {
      datesheetId: String(ds._id),
      title: ds.title,
      revisionNumber: ds.revisionNumber,
      isRevised: ds.isRevised,
      publicationDate: ds.publicationDate,
      lastUpdated: ds.lastUpdated,
      originalPdfUrl: ds.originalPdfUrl,
      studentCategory: ds.studentCategory,
      documentNotes: ds.documentNotes || []
    });

    const baseStatus = computeExamStatus(primary.exam.examinationDate, now);
    const startT = primary.exam.startTime || primary.exam.examinationStartTime;
    const endT = primary.exam.endTime || primary.exam.examinationEndTime;

    matchedPapers.push({
      examinationId: String(primary.exam._id),
      serialNumber: paper.serialNumber,
      paperCode: primary.exam.paperCode,
      subjectName: primary.exam.description || primary.exam.subjectName,
      paperName: primary.exam.description || primary.exam.subjectName,
      subject: primary.exam.subject || '',
      semester: primary.exam.semester || paper.semester,
      paperType: paper.paperType || primary.exam.paperType || primary.exam.examinationType,
      inputSubjectName: paper.paperName,
      examinationDate: primary.exam.examinationDate,
      examinationDay: primary.exam.examinationDay,
      startTime: startT,
      endTime: endT,
      examinationStartTime: startT,
      examinationEndTime: endT,
      session: primary.exam.session || '',
      examinationType: primary.exam.paperType || primary.exam.examinationType,
      status: hasConflict ? 'Conflict - Verify Official Datesheet' : baseStatus,
      hasConflict,
      conflictingOptions: hasConflict
        ? Array.from(uniqueSchedules.values()).map(({ exam, ds: conflictDs }) => ({
            datesheetId: String(conflictDs._id),
            datesheetTitle: conflictDs.title,
            lastUpdated: conflictDs.lastUpdated,
            examinationDate: exam.examinationDate,
            examinationDay: exam.examinationDay,
            examinationStartTime: exam.startTime || exam.examinationStartTime,
            examinationEndTime: exam.endTime || exam.examinationEndTime
          }))
        : [],
      sourceDatesheet: {
        datesheetId: String(ds._id),
        title: ds.title,
        revisionNumber: ds.revisionNumber,
        isRevised: ds.isRevised,
        lastUpdated: ds.lastUpdated,
        originalPdfUrl: ds.originalPdfUrl
      },
      isNextUpcoming: false
    });
  }

  // Sort chronologically by examination date, then start time
  matchedPapers.sort((a, b) => {
    const dDiff = new Date(a.examinationDate).getTime() - new Date(b.examinationDate).getTime();
    if (dDiff !== 0) return dDiff;
    return String(a.examinationStartTime).localeCompare(String(b.examinationStartTime));
  });

  const nextUpcoming = matchedPapers.find(
    (p) => !p.hasConflict && (p.status === 'Today' || p.status === 'Upcoming')
  );
  if (nextUpcoming) {
    nextUpcoming.isNextUpcoming = true;
  }

  let courseInfo = null;
  if (courseId) {
    courseInfo = await Course.findById(courseId).select('courseName courseCode').lean();
  }

  return {
    course: courseInfo ? courseInfo.courseName : (sessionFilteredDatesheets[0]?.courseId?.courseName || 'Not Specified'),
    courseId: courseId || null,
    semester: semester || (fallbackMainSem ? `Semester ${fallbackMainSem}` : 'Not Specified'),
    examinationSession: examinationSession || 'Not Specified',
    totalPapers: cleanedPapers.length,
    matchedCount: matchedPapers.length,
    unmatchedCount: unmatchedPapers.length,
    hasConflicts: matchedPapers.some((p) => p.hasConflict),
    matchedPapers,
    unmatchedPapers,
    sourceDatesheets: Array.from(sourceDatesheetMap.values())
  };
}

async function matchAdmitCardToSchedule(params) {
  return matchPapersToDatesheets(params);
}

module.exports = {
  matchPapersToDatesheets,
  matchAdmitCardToSchedule,
  computeExamStatus,
  UNMATCHED_MESSAGE
};
