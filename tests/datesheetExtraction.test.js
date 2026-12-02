const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const PDFDocument = require('pdfkit');
const { createCanvas } = require('@napi-rs/canvas');
const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.USE_IN_MEMORY_DB = 'true';
process.env.JWT_SECRET = 'test-jwt-secret-key-for-du-exam-tracker';
process.env.ADMIN_EMAIL = 'admin@duexamtracker.in';
process.env.ADMIN_PASSWORD = 'TestAdminPassword!2026';

const { connectDatabase, disconnectDatabase } = require('../config/db');
const { ensureAdminAccount, ensureDefaultCourses } = require('../services/seedService');
const { extractDatesheetFromBuffer } = require('../services/datesheetParser');
const app = require('../app');

/**
 * Generates a 4-page PDF matching the exact visual geometry, multi-line wrapping,
 * group headers, 16 Dec elective block, notes, and Page 4 signature block of
 * "B.Com (Prog) · December 2026.pdf".
 */
function buildBComProgDec2026PdfBuffer() {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 30 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const drawHeader = (pageLabel) => {
      doc.font('Helvetica').fontSize(8).fillColor('#000000')
        .text('Printed: 29-10-2026 09:37:32 AM IST', 25, 14, { lineBreak: false });
      doc.text(pageLabel, 545, 795, { lineBreak: false });
    };

    const drawGroupBanner = (y, line1, line2 = '') => {
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#000000');
      doc.text(line1, 32, y, { width: 530 });
      let nextY = y + 12;
      if (line2) {
        doc.text(line2, 32, nextY, { width: 530 });
        nextY += 12;
      }
      // Table column headers (at exact column X coordinates)
      doc.font('Helvetica-Bold').fontSize(8);
      doc.text('DATE OF', 32, nextY + 6);
      doc.text('EXAM', 32, nextY + 16);
      doc.text('START', 92, nextY + 6);
      doc.text('TIME', 92, nextY + 16);
      doc.text('SUBJECT', 148, nextY + 11);
      doc.text('SEMESTER', 252, nextY + 11);
      doc.text('UNIQUE PAPER', 318, nextY + 6);
      doc.text('CODE', 318, nextY + 16);
      doc.text('DESCRIPTION', 402, nextY + 11);
      return nextY + 34;
    };

    const drawRow = (y, { dateLines, timeLines, subjectLines, semester, code, descLines }) => {
      const maxLines = Math.max(
        dateLines.length,
        timeLines.length,
        subjectLines.length,
        descLines.length,
        1
      );
      const lineH = 11;
      const rowHeight = maxLines * lineH + 10;
      const centerOffset = (n) => ((maxLines - n) * lineH) / 2;

      doc.font('Helvetica').fontSize(8.5);
      dateLines.forEach((l, i) => doc.text(l, 32, y + centerOffset(dateLines.length) + i * lineH));
      timeLines.forEach((l, i) => doc.text(l, 92, y + centerOffset(timeLines.length) + i * lineH));
      subjectLines.forEach((l, i) => doc.text(l, 148, y + centerOffset(subjectLines.length) + i * lineH));
      doc.text(String(semester), 252, y + centerOffset(1));
      doc.text(code, 318, y + centerOffset(1));
      descLines.forEach((l, i) => doc.text(l, 402, y + centerOffset(descLines.length) + i * lineH));

      return y + rowHeight + 4;
    };

    // --- PAGE 1 ---
    drawHeader('1/4');
    doc.font('Helvetica-Bold').fontSize(15).text('UNIVERSITY OF DELHI', 30, 80, { align: 'center' });
    doc.fontSize(11).text('SEMESTER EXAMINATIONS — DECEMBER 2026', 30, 102, { align: 'center' });
    doc.text('Date-Sheet for B.Com (Prog)', 30, 120, { align: 'center' });
    doc.text('(NEP-UGCF-2022) Part 1, 2, 3 & 4', 30, 136, { align: 'center' });
    doc.text('(I/III/V/VII Semester) Examination December 2026', 30, 152, { align: 'center' });

    doc.font('Helvetica-Bold').fontSize(9.5).text(
      'Meant for all Regular, NCWEB students of the Colleges of the University as well as SOL students enrolled for Part-1, 2, 3 & 4 (I, III , V & VII Semester) (Simultaneous).',
      50,
      195,
      { width: 495 }
    );

    let y = 250;
    y = drawGroupBanner(
      y,
      'DATE OF EXAM: 4TH DECEMBER, 2026 (FRIDAY) | SESSION: EVENING | TIME: 02:30 PM TO 05:30 PM |',
      'TYPE: DISCIPLINE SPECIFIC CORE-13'
    );
    y = drawRow(y, {
      dateLines: ['04-12-2026'],
      timeLines: ['02:30 PM'],
      subjectLines: ['COMMERCE'],
      semester: 5,
      code: '2412093501',
      descLines: ['INCOME TAX LAW AND', 'PRACTICE']
    });

    y += 14;
    y = drawGroupBanner(
      y,
      'DATE OF EXAM: 5TH DECEMBER, 2026 (SATURDAY) | SESSION: MORNING | TIME: 09:30 AM TO 12:30 PM |',
      'TYPE: DISCIPLINE SPECIFIC CORE'
    );
    y = drawRow(y, {
      dateLines: ['05-12-', '2026'],
      timeLines: ['09:30 AM'],
      subjectLines: ['COMMERCE'],
      semester: 7,
      code: '2412094701',
      descLines: ['BUSINESS AND', 'MACROECONOMIC POLICY']
    });
    y = drawRow(y, {
      dateLines: ['05-12-', '2026'],
      timeLines: ['09:30 AM'],
      subjectLines: ['COMMERCE'],
      semester: 7,
      code: '2412094702',
      descLines: ['BANKING AND INSURANCE']
    });

    y += 14;
    y = drawGroupBanner(
      y,
      'DATE OF EXAM: 7TH DECEMBER, 2026 (MONDAY) | SESSION: EVENING | TIME: 02:30 PM TO 05:30 PM |',
      'TYPE: DISCIPLINE SPECIFIC CORE-1'
    );
    drawRow(y, {
      dateLines: ['07-12-', '2026'],
      timeLines: ['02:30 PM'],
      subjectLines: ['COMMERCE'],
      semester: 1,
      code: '2412091101',
      descLines: ['BUSINESS ORGANISATION', 'AND MANAGEMENT']
    });

    // --- PAGE 2 ---
    doc.addPage();
    drawHeader('2/4');
    y = 40;
    const page2Groups = [
      {
        h1: 'DATE OF EXAM: 8TH DECEMBER, 2026 (TUESDAY) | SESSION: EVENING | TIME: 02:30 PM TO 05:30 PM |',
        h2: 'TYPE: DISCIPLINE SPECIFIC CORE-7',
        row: { dateLines: ['08-12-2026'], timeLines: ['02:30 PM'], subjectLines: ['COMMERCE'], semester: 3, code: '2412092301', descLines: ['BUSINESS', 'STATISTICS'] }
      },
      {
        h1: 'DATE OF EXAM: 9TH DECEMBER, 2026 (WEDNESDAY) | SESSION: EVENING | TIME: 02:30 PM TO 05:30 PM',
        h2: '| TYPE: DISCIPLINE SPECIFIC CORE-14',
        row: { dateLines: ['09-12-2026'], timeLines: ['02:30 PM'], subjectLines: ['COMMERCE'], semester: 5, code: '2412093502', descLines: ['BUSEINESS', 'ECONOMICS'] }
      },
      {
        h1: 'DATE OF EXAM: 10TH DECEMBER, 2026 (THURSDAY) | SESSION: EVENING | TIME: 02:30 PM TO 05:30 PM',
        h2: '| TYPE: DISCIPLINE SPECIFIC CORE-8',
        row: { dateLines: ['10-12-2026'], timeLines: ['02:30 PM'], subjectLines: ['COMMERCE'], semester: 3, code: '2412092302', descLines: ['FINANCIAL', 'MANAGEMENT'] }
      },
      {
        h1: 'DATE OF EXAM: 11TH DECEMBER, 2026 (FRIDAY) | SESSION: EVENING | TIME: 02:30 PM TO 05:30 PM |',
        h2: 'TYPE: DISCIPLINE SPECIFIC CORE-2',
        row: { dateLines: ['11-12-2026'], timeLines: ['02:30 PM'], subjectLines: ['COMMERCE'], semester: 1, code: '2412091102', descLines: ['BUSINESS LAWS'] }
      },
      {
        h1: 'DATE OF EXAM: 12TH DECEMBER, 2026 (SATURDAY) | SESSION: EVENING | TIME: 02:30 PM TO 05:30 PM',
        h2: '| TYPE: DISCIPLINE SPECIFIC CORE-15',
        row: { dateLines: ['12-12-2026'], timeLines: ['02:30 PM'], subjectLines: ['COMMERCE'], semester: 5, code: '2412093503', descLines: ['MANAGEMENT IN', 'ACCOUNTING'] }
      },
      {
        h1: 'DATE OF EXAM: 14TH DECEMBER, 2026 (MONDAY) | SESSION: EVENING | TIME: 02:30 PM TO 05:30 PM |',
        h2: 'TYPE: DISCIPLINE SPECIFIC CORE-3',
        row: { dateLines: ['14-12-2026'], timeLines: ['02:30 PM'], subjectLines: ['COMMERCE'], semester: 1, code: '2412091103', descLines: ['FINANCIAL', 'ACCOUNTING'] }
      }
    ];
    for (const g of page2Groups) {
      y = drawGroupBanner(y, g.h1, g.h2);
      y = drawRow(y, g.row);
      y += 10;
    }

    // --- PAGE 3 ---
    doc.addPage();
    drawHeader('3/4');
    y = 40;
    y = drawGroupBanner(
      y,
      'DATE OF EXAM: 15TH DECEMBER, 2026 (TUESDAY) | SESSION: EVENING | TIME: 02:30 PM TO 05:30 PM |',
      'TYPE: DISCIPLINE SPECIFIC CORE-9'
    );
    y = drawRow(y, {
      dateLines: ['15-12-2026'],
      timeLines: ['02:30 PM'],
      subjectLines: ['COMMERCE'],
      semester: 3,
      code: '2412092303',
      descLines: ['PRINCIPLES OF', 'MARKETING']
    });

    y += 12;
    y = drawGroupBanner(
      y,
      'DATE OF EXAM: 16TH DECEMBER, 2026 (WEDNESDAY) | SESSION: EVENING | TIME: 02:30 TO 05:30',
      'PM | TYPE: DISCIPLINE SPECIFIC ELECTIVE'
    );

    const dec16Rows = [
      { subjectLines: ['COMMERCE'], code: '2413090001', descLines: ['ORGANISATIONAL', 'BEHAVIOUR'] },
      { subjectLines: ['COMMERCE'], code: '2413090002', descLines: ['FINANCIAL MARKETS', 'AND INSTITUTIONS'] },
      { subjectLines: ['COMMERCE'], code: '2413090003', descLines: ['SUSTAINABILITY', 'MARKETING'] },
      { subjectLines: ['COMMERCE'], code: '2413090004', descLines: ['BUSINESS', 'MATHEMATICS'] },
      { subjectLines: ['COMMERCE'], code: '2413090005', descLines: ['ACCOUNTING FOR', 'MERGERS AND', 'ACQUISITIONS AND', 'VALIDATION'] },
      { subjectLines: ['COMMERCE'], code: '2413090006', descLines: ['AUTIDING'] },
      { subjectLines: ['COMMERCE'], code: '2413090007', descLines: ['BUSINESS TAX', 'PROCEDURE AND', 'MANAGEMENT'] },
      { subjectLines: ['COMMERCE'], code: '2413090008', descLines: ['INTERNATIONAL', 'MONETARY AND', 'FINANCIAL', 'ENVIRONMENT'] },
      { subjectLines: ['ENTREPRENEURSHIP AND', 'SMALL BUSINESS /', 'COMMERCE'], code: '2413080026', descLines: ['BUSINESS RESEARCH', 'METHODOLOGY'] }
    ];

    for (const r of dec16Rows) {
      y = drawRow(y, {
        dateLines: ['16-12-', '2026'],
        timeLines: ['02:30', 'PM'],
        subjectLines: r.subjectLines,
        semester: 5,
        code: r.code,
        descLines: r.descLines
      });
    }

    y += 14;
    doc.font('Helvetica-Bold').fontSize(9).text('Note', 32, y);
    y += 14;
    doc.font('Helvetica').fontSize(8.5).text(
      '* All information related to the datesheet, including modifications and updates, shall be notified only on the official website of the University of Delhi.',
      32,
      y,
      { width: 530 }
    );
    y += 24;
    doc.text(
      '* This is a compulsory paper except for students who have studied GE Principles of Macroeconomics I (ECON026) and/or Principles of Macroeconomics II (ECON028). Such students shall not study DSC 7.1 and shall study Banking and Insurance (DSC 7.2).',
      32,
      y,
      { width: 530 }
    );

    // --- PAGE 4 (Signature & Date only) ---
    doc.addPage();
    drawHeader('4/4');
    doc.font('Helvetica-Oblique').fontSize(10).text('Delhi, 27 October 2026', 32, 36);
    doc.font('Helvetica-Bold').fontSize(9).text('Controller of Examinations', 430, 70);

    doc.end();
  });
}

function buildScannedImagePdfBuffer() {
  return new Promise((resolve, reject) => {
    const canvas = createCanvas(1200, 1600);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, 1200, 1600);
    ctx.fillStyle = '#000000';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText('UNIVERSITY OF DELHI', 420, 80);
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText('Date-Sheet for B.A. (Prog) Examination December 2026', 250, 125);
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText('DATE OF EXAM: 18TH DECEMBER, 2026 (FRIDAY) | SESSION: MORNING | TIME: 09:30 AM TO 12:30 PM | TYPE: DSC', 40, 210);
    ctx.fillText('DATE OF EXAM   START TIME   SUBJECT   SEMESTER   UNIQUE PAPER CODE   DESCRIPTION', 40, 270);
    ctx.font = '20px sans-serif';
    ctx.fillText('18-12-2026   09:30 AM   ECONOMICS   3   2272092301   INTERMEDIATE MACROECONOMICS', 40, 330);

    const pngBuffer = canvas.toBuffer('image/png');
    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.image(pngBuffer, 0, 0, { width: 595, height: 842 });
    doc.end();
  });
}

describe('DU Datesheet PDF Extraction Engine Validation', () => {
  let adminToken = '';
  let bcomProgCourse = null;

  before(async () => {
    await connectDatabase();
    await ensureAdminAccount();
    const courses = await ensureDefaultCourses();
    bcomProgCourse = courses.find((c) => c.courseCode === 'BCOM-PROG');
    const loginRes = await request(app)
      .post('/api/admin/login')
      .send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
    adminToken = loginRes.body.token;
  });

  after(async () => {
    await disconnectDatabase();
  });

  it('extracts all 4 pages, metadata, 11 exam groups, all 20 rows, 16 Dec electives, notes, and excludes Page 4 signature', async () => {
    const pdfBuf = await buildBComProgDec2026PdfBuffer();
    const result = await extractDatesheetFromBuffer(pdfBuf);

    assert.equal(result.strategy, 'pdfjs-text');
    assert.equal(result.numPages, 4);

    // Document metadata
    assert.equal(result.metadata.university, 'University of Delhi');
    assert.equal(result.metadata.course, 'B.Com (Prog)');
    assert.equal(result.metadata.scheme, 'NEP-UGCF-2022');
    assert.equal(result.metadata.examinationSession, 'December 2026');
    assert.equal(result.metadata.academicYear, '2026');
    assert.deepEqual(result.metadata.semestersCovered, [1, 3, 5, 7]);
    assert.deepEqual(result.metadata.studentCategories, ['Regular', 'NCWEB', 'SOL']);

    // Groups & rows
    assert.equal(result.groups.length, 11);
    assert.equal(result.entries.length, 20);

    // Verify 5 Dec multiple rows under one group
    const dec5 = result.entries.filter((e) => e.examinationDate === '2026-12-05');
    assert.equal(dec5.length, 2);
    assert.equal(dec5[0].paperCode, '2412094701');
    assert.equal(dec5[0].description, 'BUSINESS AND MACROECONOMIC POLICY');
    assert.equal(dec5[0].semester, 7);
    assert.equal(dec5[0].session, 'MORNING');
    assert.equal(dec5[0].startTime, '09:30 AM');
    assert.equal(dec5[1].paperCode, '2412094702');
    assert.equal(dec5[1].description, 'BANKING AND INSURANCE');

    // Verify 16 Dec elective section (all 9 entries, 4-line description, different subject)
    const dec16 = result.entries.filter((e) => e.examinationDate === '2026-12-16');
    assert.equal(dec16.length, 9);
    const mergerRow = dec16.find((e) => e.paperCode === '2413090005');
    assert.equal(
      mergerRow.description,
      'ACCOUNTING FOR MERGERS AND ACQUISITIONS AND VALIDATION'
    );
    const lastElective = dec16.find((e) => e.paperCode === '2413080026');
    assert.equal(lastElective.subject, 'ENTREPRENEURSHIP AND SMALL BUSINESS / COMMERCE');
    assert.equal(lastElective.description, 'BUSINESS RESEARCH METHODOLOGY');
    assert.equal(lastElective.semester, 5);
    assert.equal(lastElective.sourcePage, 3);

    // Verify unusual source spelling is preserved and flagged YELLOW (not silently changed!)
    const buseinessRow = result.entries.find((e) => e.paperCode === '2412093502');
    assert.equal(buseinessRow.description, 'BUSEINESS ECONOMICS');
    assert.equal(buseinessRow.verificationStatus, 'yellow');

    const autidingRow = result.entries.find((e) => e.paperCode === '2413090006');
    assert.equal(autidingRow.description, 'AUTIDING');
    assert.equal(autidingRow.verificationStatus, 'yellow');

    // Verify Document Notes extracted separately and NOT inside rows
    assert.equal(result.documentNotes.length, 2);
    assert.match(result.documentNotes[1], /DSC 7\.1/);
    assert.equal(result.entries.some((e) => e.sourcePage === 4), false);

    // Report summary
    assert.equal(result.validationReport.totalGroupsFound, 11);
    assert.equal(result.validationReport.totalRowsExtracted, 20);
    assert.equal(result.validationReport.redCount, 0);
    assert.equal(result.validationReport.yellowCount, 2);
    assert.equal(result.validationReport.greenCount, 18);
  });

  it('persists verified multi-semester datesheet in MongoDB and matches Semester 5 student admit card accurately', async () => {
    const pdfBuf = await buildBComProgDec2026PdfBuffer();

    const extractRes = await request(app)
      .post('/api/admin/datesheets/extract')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('pdf', pdfBuf, 'BCom-Prog-December-2026.pdf');

    assert.equal(extractRes.status, 200);
    assert.equal(extractRes.body.entries.length, 20);

    // Save & publish after admin verification
    const createRes = await request(app)
      .post('/api/admin/datesheets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Date-Sheet for B.Com (Prog) — December 2026',
        university: extractRes.body.metadata.university,
        course: extractRes.body.metadata.course,
        courseId: bcomProgCourse._id,
        scheme: extractRes.body.metadata.scheme,
        semester: 'Semester 1, 3, 5, 7',
        semestersCovered: extractRes.body.metadata.semestersCovered,
        examinationSession: 'December 2026',
        academicYear: '2026',
        examinationType: 'Theory',
        studentCategory: 'Regular',
        studentCategories: extractRes.body.metadata.studentCategories,
        documentNotes: extractRes.body.documentNotes,
        originalPdfUrl: extractRes.body.originalPdfUrl,
        originalPdfName: extractRes.body.originalPdfName,
        status: 'published',
        verified: true,
        entries: extractRes.body.entries
      });

    assert.equal(createRes.status, 201);
    assert.equal(createRes.body.examinationsCount, 20);
    assert.equal(createRes.body.datesheet.status, 'published');

    // Match Semester 5 student admit card papers against the multi-semester datesheet
    const matchRes = await request(app)
      .post('/api/admit-card/match')
      .send({
        courseId: String(bcomProgCourse._id),
        semester: 'Semester V',
        examinationSession: 'December 2026',
        studentCategory: 'SOL',
        subjects: [
          { paperCode: '2412093501', subjectName: 'Income Tax Law and Practice' },
          { paperCode: '2413080026', subjectName: 'Business Research Methodology' },
          // A Semester 1 paper code should NOT match when student is Semester V
          { paperCode: '2412091101', subjectName: 'Business Organisation and Management' }
        ]
      });

    assert.equal(matchRes.status, 200);
    assert.equal(matchRes.body.timetable.matchedCount, 2);
    assert.equal(matchRes.body.timetable.unmatchedCount, 1);
    assert.equal(matchRes.body.timetable.matchedPapers[0].paperCode, '2412093501');
    assert.equal(matchRes.body.timetable.matchedPapers[1].paperCode, '2413080026');
  });

  it('triggers Strategy B (Tesseract OCR fallback) automatically on scanned image-only PDFs', async () => {
    const scannedPdfBuf = await buildScannedImagePdfBuffer();
    const ocrResult = await extractDatesheetFromBuffer(scannedPdfBuf);
    assert.equal(ocrResult.strategy, 'ocr-tesseract');
    assert.equal(ocrResult.numPages, 1);
    assert.ok(ocrResult.rawText.includes('UNIVERSITY OF DELHI'));
    assert.ok(ocrResult.groups.length >= 1);
  });
});
