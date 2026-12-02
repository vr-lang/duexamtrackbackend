const fs = require('fs/promises');
const { extractPageCoordinatesFromPdfBuffer } = require('./pdfTextExtractor');
const { ocrImageFileToCoordinates, ocrScannedPdfFirstPage } = require('./ocrService');
const { groupPageItemsIntoLines } = require('./datesheetParser');
const {
  hasDevanagari,
  hasCorruptedDevanagari,
  recoverHindiCellsWithOcr
} = require('./hindiOcrService');
const {
  normalizePaperCode,
  parseSemesterNumber,
  formatSemesterLabel,
  hasCorruptedEncoding
} = require('../utils/normalize');

const MIN_PAGE1_TEXT_CHARS = 100;
const PAPER_CODE_REGEX = /\b([A-Z]{1,6}-\d{2,6}[A-Z0-9-]*|\d{7,12}|[A-Z]{2,5}\d{3,6})\b/;
const KNOWN_PAPER_TYPES = new Set([
  'DSC',
  'DSE',
  'SEC',
  'GE',
  'GEL',
  'AEC',
  'AECC',
  'VAC',
  'CORE',
  'ELECTIVE',
  'ABILITY',
  'SKILL'
]);

function resolveCourseMatch(programme, examinationType, college, activeCourses = []) {
  const combined = `${programme || ''} ${examinationType || ''} ${college || ''}`.toUpperCase();

  if (/\bNCWEB\b/.test(combined)) {
    const ncweb = activeCourses.find((c) => c.courseName.toLowerCase() === 'ncweb');
    if (ncweb) return { courseId: String(ncweb._id), courseName: ncweb.courseName };
  }

  if (/\bSCHOOL OF OPEN LEARNING\b|\bSOL\b/.test(examinationType?.toUpperCase() || '')) {
    const sol = activeCourses.find((c) => c.courseName.toLowerCase() === 'sol');
    if (sol) return { courseId: String(sol._id), courseName: sol.courseName };
  }

  const progUpper = String(programme || '').toUpperCase();
  const isHons = /\bHONS?\b|\bHONOURS\b/.test(progUpper);

  const aliases = [
    { match: () => /BACHELOR OF COMMERCE|B\.?\s*COM/i.test(progUpper) && isHons, target: 'b.com honours' },
    { match: () => /BACHELOR OF COMMERCE|B\.?\s*COM/i.test(progUpper) && !isHons, target: 'b.com programme' },
    { match: () => /BACHELOR OF ARTS|B\.?\s*A\.?/i.test(progUpper) && isHons, target: 'b.a. honours' },
    { match: () => /BACHELOR OF ARTS|B\.?\s*A\.?/i.test(progUpper) && !isHons, target: 'b.a. programme' },
    { match: () => /BACHELOR OF SCIENCE|B\.?\s*SC/i.test(progUpper), target: 'b.sc. courses' }
  ];

  for (const rule of aliases) {
    if (rule.match()) {
      const found = activeCourses.find((c) => c.courseName.toLowerCase() === rule.target);
      if (found) return { courseId: String(found._id), courseName: found.courseName };
    }
  }

  for (const c of activeCourses) {
    if (progUpper.includes(c.courseName.toUpperCase()) || progUpper.includes(c.courseCode.toUpperCase())) {
      return { courseId: String(c._id), courseName: c.courseName };
    }
  }

  return { courseId: '', courseName: '' };
}

function extractStudentDetailsFromLines(lines, activeCourses = []) {
  const details = {
    university: 'University of Delhi',
    examinationSession: '',
    programmeCode: '',
    programme: '',
    college: '',
    mainTerm: null,
    mainTermLabel: '',
    examinationType: '',
    formStatus: '',
    courseId: '',
    courseName: ''
  };

  for (const line of lines) {
    const text = line.text;

    if (/^University of Delhi$/i.test(text)) {
      details.university = 'University of Delhi';
      continue;
    }

    const sessMatch = text.match(/^(?:Examination(?:\s+Session)?)\s*:?\s*([A-Za-z0-9/\-–\s]+20\d{2})$/i);
    if (sessMatch && !details.examinationSession) {
      details.examinationSession = sessMatch[1].trim();
      continue;
    }

    const formMatch = text.match(/Exam Form Number\s*\/\s*Status\s*:\s*[^/]+\/\s*([A-Za-z]+)/i);
    if (formMatch) {
      details.formStatus = formMatch[1].toUpperCase().trim();
      continue;
    }

    // Use coordinate split between left label column and right value column when available
    const leftVal = line.items.filter((i) => i.x < 140).map((i) => i.str).join(' ').trim();
    const rightVal = line.items.filter((i) => i.x >= 140).map((i) => i.str).join(' ').trim();

    if (/^College\/Department/i.test(leftVal) || /^College\/Department/i.test(text)) {
      details.college = rightVal || text.replace(/^College\/Department\s*:?\s*/i, '').trim();
    } else if (/^(?:Programme|Course)\b/i.test(leftVal) || /^(?:Programme|Course)\s*:/i.test(text)) {
      const progRaw =
        (rightVal && !/^(?:Programme|Course)/i.test(leftVal) ? '' : rightVal) ||
        text.replace(/^(?:Programme|Course)\s*:?\s*/i, '').trim();
      const progMatch = progRaw.match(/^(\d{3,8})\s*:\s*(.+)$/);
      if (progMatch) {
        details.programmeCode = progMatch[1].trim();
        details.programme = progMatch[2].trim();
      } else {
        details.programme = progRaw;
      }
    } else if (/^(?:Term|Semester)$/i.test(leftVal) || /^(?:Term|Semester)\s*[:\s]/i.test(text)) {
      const termRaw =
        (rightVal && /^(?:Term|Semester)/i.test(leftVal) ? rightVal : '') ||
        text.replace(/^(?:Term|Semester)\s*:?\s*/i, '').trim();
      details.mainTermLabel = termRaw;
      details.mainTerm = parseSemesterNumber(termRaw);
    } else if (/^Examination Type/i.test(leftVal) || /^Examination Type/i.test(text)) {
      details.examinationType = (rightVal || text.replace(/^Examination Type\s*:?\s*/i, '')).toUpperCase().trim();
    }
    // Intentionally skip Father's Name, Mother's Name, Gender, Enrolment Number, Roll Number, Student Name for privacy
  }

  const courseResolved = resolveCourseMatch(
    details.programme,
    details.examinationType,
    details.college,
    activeCourses
  );
  details.courseId = courseResolved.courseId;
  details.courseName = courseResolved.courseName;

  return details;
}

function detectAdmitCardTableColumns(headerLine, pageWidth = 595) {
  const cols = {
    serialNumber: null,
    paperTerm: null,
    paperCode: null,
    paperName: null,
    paperType: null
  };

  for (const item of headerLine.items) {
    const up = item.str.toUpperCase();
    if (cols.serialNumber === null && (up.includes('S.NO') || up === 'S.NO.')) {
      cols.serialNumber = item.x;
    } else if (cols.paperTerm === null && (up.includes('PAPER TERM') || up.includes('TERM'))) {
      cols.paperTerm = item.x;
    } else if (cols.paperCode === null && (up.includes('UNIQUE') || up.includes('PAPER CODE'))) {
      cols.paperCode = item.x;
    } else if (cols.paperName === null && (up.includes('PAPER NAME') || up.includes('TITLE') || up.includes('DESCRIPTION'))) {
      cols.paperName = item.x;
    } else if (cols.paperType === null && up.includes('PAPER TYPE')) {
      cols.paperType = item.x;
    }
  }

  if (Object.values(cols).every((v) => typeof v === 'number')) {
    const pad = 8;
    return [
      { key: 'serialNumber', minX: 0, maxX: cols.paperTerm - pad },
      { key: 'paperTerm', minX: cols.paperTerm - pad, maxX: cols.paperCode - pad },
      { key: 'paperCode', minX: cols.paperCode - pad, maxX: cols.paperName - pad },
      { key: 'paperName', minX: cols.paperName - pad, maxX: cols.paperType - pad },
      { key: 'paperType', minX: cols.paperType - pad, maxX: Infinity }
    ];
  }

  return [
    { key: 'serialNumber', minX: 0, maxX: pageWidth * 0.065 },
    { key: 'paperTerm', minX: pageWidth * 0.065, maxX: pageWidth * 0.22 },
    { key: 'paperCode', minX: pageWidth * 0.22, maxX: pageWidth * 0.43 },
    { key: 'paperName', minX: pageWidth * 0.43, maxX: pageWidth * 0.87 },
    { key: 'paperType', minX: pageWidth * 0.87, maxX: Infinity }
  ];
}

function classifyCol(x, colRanges) {
  for (const c of colRanges) {
    if (x >= c.minX && x < c.maxX) return c.key;
  }
  return colRanges[colRanges.length - 1].key;
}

function extractPapersFromLines(lines, pageWidth = 595) {
  const headerIdx = lines.findIndex((l) => {
    const up = l.text.toUpperCase();
    return up.includes('UNIQUE PAPER CODE') || (up.includes('S.NO') && up.includes('PAPER'));
  });

  const startIdx = headerIdx >= 0 ? headerIdx + 1 : 0;
  const colRanges =
    headerIdx >= 0
      ? detectAdmitCardTableColumns(lines[headerIdx], pageWidth)
      : detectAdmitCardTableColumns({ items: [] }, pageWidth);

  const tableLines = [];
  for (let i = startIdx; i < lines.length; i += 1) {
    const text = lines[i].text;
    if (/^(Undertaking|NOTE:|<Student'?s Signature>|Important\b|FOR COLLEGES TO TICK)/i.test(text)) {
      break;
    }
    tableLines.push(lines[i]);
  }

  const papers = [];
  for (const line of tableLines) {
    const bucket = {
      serialNumber: [],
      paperTerm: [],
      paperCode: [],
      paperName: [],
      paperType: []
    };
    const nameItems = [];

    for (const item of line.items) {
      const col = classifyCol(item.x, colRanges);
      bucket[col].push(item.str);
      if (col === 'paperName') nameItems.push(item);
    }

    const rawSno = bucket.serialNumber.join(' ').trim();
    const rawTerm = bucket.paperTerm.join(' ').replace(/\s+/g, ' ').trim();
    const rawCode = bucket.paperCode.join(' ').trim();
    const rawName = bucket.paperName.join(' ').replace(/\s+/g, ' ').trim();
    const rawType = bucket.paperType.join(' ').toUpperCase().trim();

    let nameBbox = null;
    if (nameItems.length > 0) {
      nameBbox = {
        minX: Math.min(...nameItems.map((i) => i.x)),
        maxX: Math.max(...nameItems.map((i) => i.x + (i.width || 12))),
        minY: Math.min(...nameItems.map((i) => i.y)),
        maxY: Math.max(...nameItems.map((i) => i.y + (i.height || 10)))
      };
    }

    const codeMatch = rawCode.match(PAPER_CODE_REGEX) || line.text.match(PAPER_CODE_REGEX);

    if (codeMatch) {
      const paperCode = normalizePaperCode(codeMatch[1]);
      // Avoid mistaking roll number or form number if outside table
      if (!paperCode || paperCode.length < 5) continue;

      const serialNumber = /^\d+$/.test(rawSno) ? Number(rawSno) : papers.length + 1;
      const semester = parseSemesterNumber(rawTerm);
      const paperTerm = rawTerm || (semester ? `${semester} SEMESTER` : '');
      const paperName = rawName || `Paper ${paperCode}`;
      const paperType = rawType || (KNOWN_PAPER_TYPES.has(rawType) ? rawType : '');

      const encodingCorrupted = hasCorruptedEncoding(paperName) || hasCorruptedDevanagari(paperName);
      const needsManualVerification =
        encodingCorrupted || !semester || !paperName || paperName.startsWith('Paper ');

      let verificationWarning = '';
      if (encodingCorrupted) {
        verificationWarning =
          'Hindi or non-ASCII font encoding may contain corrupted characters. Please verify the subject name against your original admit card PDF.';
      } else if (!semester) {
        verificationWarning = 'Could not detect paper semester from Paper Term column.';
      }

      papers.push({
        serialNumber,
        paperTerm,
        semester,
        paperCode,
        paperName,
        paperType,
        needsManualVerification,
        verificationWarning,
        _nameBbox: nameBbox
      });
    } else if (papers.length > 0 && rawName && !rawSno && !rawTerm) {
      // Continuation line of a wrapped multi-line paper name
      const prev = papers[papers.length - 1];
      prev.paperName = `${prev.paperName} ${rawName}`.replace(/\s+/g, ' ').trim();
      if (nameBbox) {
        prev._nameBbox = prev._nameBbox
          ? {
              minX: Math.min(prev._nameBbox.minX, nameBbox.minX),
              maxX: Math.max(prev._nameBbox.maxX, nameBbox.maxX),
              minY: Math.min(prev._nameBbox.minY, nameBbox.minY),
              maxY: Math.max(prev._nameBbox.maxY, nameBbox.maxY)
            }
          : nameBbox;
      }
      if (hasCorruptedEncoding(rawName) || hasCorruptedDevanagari(rawName)) {
        prev.needsManualVerification = true;
        prev.verificationWarning =
          'Hindi or non-ASCII font encoding may contain corrupted characters. Please verify the subject name against your original admit card PDF.';
      }
    }
  }

  return papers;
}

async function extractAdmitCardFromBuffer({ buffer, mimeType, filePath, activeCourses = [] }) {
  let extractionMethod = 'pdf-coordinates';
  let page1 = null;
  let pdfBuf = null;
  const warnings = [];

  if (mimeType === 'application/pdf') {
    pdfBuf = buffer || (await fs.readFile(filePath));
    // Prioritize Page 1 ONLY — never treat Page 2 instructions/signatures as papers
    const coord = await extractPageCoordinatesFromPdfBuffer(pdfBuf, [1]);
    if (coord.nonSpaceChars >= MIN_PAGE1_TEXT_CHARS && coord.pages[0]) {
      page1 = coord.pages[0];
    } else {
      extractionMethod = 'ocr-tesseract';
      const ocr = await ocrScannedPdfFirstPage(pdfBuf);
      page1 = ocr.page;
      warnings.push(
        'PDF lacked sufficient selectable text; OCR fallback was used on Page 1. Please verify extracted paper codes carefully.'
      );
    }
  } else {
    extractionMethod = 'ocr-tesseract';
    const ocr = await ocrImageFileToCoordinates(filePath);
    page1 = ocr.page;
    if (ocr.nonSpaceChars < 20) {
      warnings.push(
        'OCR could not read clear text from this image. Please check image clarity or enter your paper codes manually below.'
      );
    }
  }

  const lines = groupPageItemsIntoLines(page1?.items || [], 4.5);
  const studentDetails = extractStudentDetailsFromLines(lines, activeCourses);
  let papers = extractPapersFromLines(lines, page1?.width || 595);

  // Targeted hin+eng OCR fallback for corrupted Hindi paper names on PDF Page 1
  if (pdfBuf && extractionMethod === 'pdf-coordinates') {
    const hindiTargets = [];
    for (let i = 0; i < papers.length; i += 1) {
      if (hasCorruptedDevanagari(papers[i].paperName) && papers[i]._nameBbox) {
        hindiTargets.push({
          key: `admit:${i}`,
          pageNumber: 1,
          bbox: papers[i]._nameBbox
        });
      }
    }
    if (hindiTargets.length > 0) {
      try {
        const ocrMap = await recoverHindiCellsWithOcr(pdfBuf, hindiTargets);
        papers = papers.map((p, i) => {
          const hit = ocrMap.get(`admit:${i}`);
          if (!hit) return p;
          const next = { ...p, rawPdfText: p.paperName, ocrConfidence: hit.confidence };
          if (hit.text && hasDevanagari(hit.text) && !hasCorruptedDevanagari(hit.text)) {
            next.paperName = hit.text;
            next.needsManualVerification = true;
            next.verificationWarning = `Hindi title recovered via hin+eng OCR (${hit.confidence}% confidence) — please verify against your admit card PDF.`;
          } else {
            next.needsManualVerification = true;
            next.verificationWarning =
              'Hindi text could not be cleanly decoded — please verify or edit the subject name manually.';
          }
          return next;
        });
      } catch (_ocrErr) {
        // Keep flagged manual verification warning
      }
    }
  }

  papers = papers.map(({ _nameBbox, ...cleanPaper }) => cleanPaper);

  if (papers.length === 0) {
    warnings.push(
      'No paper rows were automatically detected from Page 1. Use "Add Paper" below to enter your paper codes manually.'
    );
  }

  const corruptedCount = papers.filter((p) => p.needsManualVerification).length;
  if (corruptedCount > 0) {
    warnings.push(
      `${corruptedCount} paper title(s) contain uncertain/non-ASCII font encoding or missing fields and are flagged for manual verification.`
    );
  }

  const mainSemesterLabel = studentDetails.mainTerm
    ? formatSemesterLabel(studentDetails.mainTerm)
    : '';

  return {
    extractionMethod,
    studentDetails: {
      university: studentDetails.university,
      programme: studentDetails.programme,
      programmeCode: studentDetails.programmeCode,
      college: studentDetails.college,
      mainTerm: studentDetails.mainTerm,
      mainTermLabel: studentDetails.mainTermLabel,
      examinationType: studentDetails.examinationType,
      examinationSession: studentDetails.examinationSession,
      formStatus: studentDetails.formStatus,
      courseId: studentDetails.courseId,
      courseName: studentDetails.courseName
    },
    papers,
    extractionStatus: 'NEEDS_VERIFICATION',
    // Compatibility fields used by existing frontend / callers
    courseId: studentDetails.courseId,
    courseName: studentDetails.courseName || studentDetails.programme,
    semester: mainSemesterLabel,
    examinationSession: studentDetails.examinationSession,
    subjects: papers.map((p) => ({
      serialNumber: p.serialNumber,
      paperCode: p.paperCode,
      subjectName: p.paperName,
      paperName: p.paperName,
      paperTerm: p.paperTerm,
      semester: p.semester,
      paperType: p.paperType,
      needsManualVerification: p.needsManualVerification,
      verificationWarning: p.verificationWarning
    })),
    warnings
  };
}

async function extractAdmitCardInfo({ filePath, mimeType, activeCourses = [] }) {
  return extractAdmitCardFromBuffer({ filePath, mimeType, activeCourses });
}

module.exports = {
  extractAdmitCardFromBuffer,
  extractAdmitCardInfo,
  extractStudentDetailsFromLines,
  extractPapersFromLines,
  resolveCourseMatch
};
