const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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
const { extractAdmitCardFromBuffer } = require('../services/admitCardExtractor');
const env = require('../config/env');
const app = require('../app');

const REAL_DATESHEET_PATH =
  '/Users/yuvrajsingh/.gemini/antigravity/brain/2988c9c3-e7f9-47c7-897e-9fefff57b391/.user_uploaded/media_1796191684941_85e9f4d7.pdf';
const REAL_ADMIT_CARD_PATH =
  '/Users/yuvrajsingh/.gemini/antigravity/brain/2988c9c3-e7f9-47c7-897e-9fefff57b391/.user_uploaded/media_1796193369193_d605176b.pdf';

function buildFallbackAdmitCardPdfBuffer() {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 20 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.font('Helvetica-Bold').fontSize(16).text('University of Delhi', 240, 25);
    doc.fontSize(12).text('Examination Nov-Dec 2026', 250, 46);
    doc.text('Admit Card', 290, 62);
    doc.font('Helvetica').fontSize(9).text('Print Date: 2026-12-02 11:35:37', 410, 86);
    doc.text('Exam Form Number / Status: 2600761 / VERIFIED', 310, 99);

    const metaRows = [
      ['Examination Roll Number', '24345223733'],
      ['College/Department', '062: Satyawati College'],
      ['Programme', '22503 : BACHELOR OF COMMERCE'],
      ['Enrolment Number', '24SOLNBCOM007286'],
      ['Term', '5 SEMESTER'],
      ['Examination Type', 'REGULAR'],
      ['Gender', 'Male'],
      ['Student Name', 'YUVRAJ SINGH'],
      ["Father's Name", 'MANOJ SINGH'],
      ["Mother's Name", 'RINKI']
    ];
    let y = 118;
    for (const [k, v] of metaRows) {
      doc.font('Helvetica').text(k, 8, y);
      doc.font('Helvetica-Bold').text(v, 155, y);
      y += 16;
    }

    y = 325;
    doc.font('Helvetica-Bold').fontSize(8.5);
    doc.text('S.No.', 6, y);
    doc.text('Paper Term', 42, y);
    doc.text('Unique Paper Code', 139, y);
    doc.text('Paper Name / Paper Title / Description', 267, y);
    doc.text('Paper Type', 527, y);

    const papers = [
      [1, '5 SEMESTER', '2036000004', 'CREATIVE WRITING', 'SEC'],
      [2, '5 SEMESTER', '2274002008', 'EDUCATION AND DEVELOPMENT', 'GE'],
      [3, '3 SEMESTER', '2055092002', "HINDI GADYA VIKAS \uE90A", 'GEL'],
      [4, '3 SEMESTER', '3126005001', 'IT SKILLS AND DATA ANALYSIS - II', 'SEC'],
      [5, '5 SEMESTER', '2412093502', 'BUSINESS ECONOMICS', 'DSC'],
      [6, '5 SEMESTER', '2412093501', 'INCOME TAX LAW AND PRACTICE', 'DSC'],
      [7, '5 SEMESTER', '2412093503', 'MANAGEMENT ACCOUNTING', 'DSC'],
      [8, '5 SEMESTER', '2413090001', 'ORGANISATIONAL BEHAVIOUR', 'DSE']
    ];
    doc.font('Helvetica').fontSize(8.5);
    for (const row of papers) {
      y += 14;
      doc.text(String(row[0]), 6, y);
      doc.text(row[1], 42, y);
      doc.text(row[2], 139, y);
      doc.text(row[3], 267, y);
      doc.text(row[4], 527, y);
    }

    doc.text('Undertaking', 6, y + 20);
    doc.addPage();
    doc.text('Important', 10, 30);
    doc.text('FOR COLLEGES TO TICK AT THE TIME OF VERIFYING THE EXAMINATION FORM', 10, 200);
    doc.end();
  });
}

function buildScannedAdmitCardImageBuffer() {
  const canvas = createCanvas(1200, 900);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, 1200, 900);
  ctx.fillStyle = '#000000';
  ctx.font = 'bold 28px sans-serif';
  ctx.fillText('University of Delhi', 450, 50);
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText('Examination Nov-Dec 2026', 440, 85);
  ctx.fillText('Programme  22503 : BACHELOR OF COMMERCE', 40, 150);
  ctx.fillText('Term  5 SEMESTER', 40, 190);
  ctx.fillText('Examination Type  REGULAR', 40, 230);
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText('S.No.   Paper Term    Unique Paper Code    Paper Name / Paper Title / Description   Paper Type', 20, 310);
  ctx.font = '18px sans-serif';
  ctx.fillText('1       5 SEMESTER    2412093501           INCOME TAX LAW AND PRACTICE              DSC', 20, 355);
  ctx.fillText('2       3 SEMESTER    3126005001           IT SKILLS AND DATA ANALYSIS - II         SEC', 20, 400);
  return canvas.toBuffer('image/png');
}

describe('DU Admit Card Extraction & End-to-End Datesheet Matching', () => {
  let adminToken = '';
  let bcomProgCourse = null;
  let activeCourses = [];
  const createdFiles = [];

  before(async () => {
    await connectDatabase();
    await ensureAdminAccount();
    activeCourses = await ensureDefaultCourses();
    bcomProgCourse = activeCourses.find((c) => c.courseCode === 'BCOM-PROG');

    const loginRes = await request(app)
      .post('/api/admin/login')
      .send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
    adminToken = loginRes.body.token;
  });

  after(async () => {
    for (const f of createdFiles) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch (_e) {
        // ignore
      }
    }
    await disconnectDatabase();
  });

  it('extracts all 8 papers, per-paper semesters (6 Sem 5, 2 Sem 3), paper types, privacy-safe metadata, and flags Hindi encoding uncertainty', async () => {
    const admitBuffer = fs.existsSync(REAL_ADMIT_CARD_PATH)
      ? fs.readFileSync(REAL_ADMIT_CARD_PATH)
      : await buildFallbackAdmitCardPdfBuffer();

    const extracted = await extractAdmitCardFromBuffer({
      buffer: admitBuffer,
      mimeType: 'application/pdf',
      activeCourses
    });

    assert.equal(extracted.extractionMethod, 'pdf-coordinates');
    assert.equal(extracted.extractionStatus, 'NEEDS_VERIFICATION');

    // Non-PII Student/Programme details
    assert.equal(extracted.studentDetails.university, 'University of Delhi');
    assert.equal(extracted.studentDetails.examinationSession, 'Nov-Dec 2026');
    assert.equal(extracted.studentDetails.programmeCode, '22503');
    assert.equal(extracted.studentDetails.programme, 'BACHELOR OF COMMERCE');
    assert.equal(extracted.studentDetails.college, '062: Satyawati College');
    assert.equal(extracted.studentDetails.mainTerm, 5);
    assert.equal(extracted.studentDetails.examinationType, 'REGULAR');
    assert.equal(extracted.studentDetails.formStatus, 'VERIFIED');
    assert.equal(extracted.studentDetails.courseId, String(bcomProgCourse._id));

    // Privacy: ensure PII is NOT included in studentDetails
    assert.equal(extracted.studentDetails.fatherName, undefined);
    assert.equal(extracted.studentDetails.motherName, undefined);
    assert.equal(extracted.studentDetails.gender, undefined);
    assert.equal(extracted.studentDetails.enrolmentNumber, undefined);
    assert.equal(extracted.studentDetails.studentName, undefined);
    assert.equal(extracted.studentDetails.examinationRollNumber, undefined);

    // Paper table assertions
    assert.equal(extracted.papers.length, 8);
    const expectedCodes = [
      '2036000004',
      '2274002008',
      '2055092002',
      '3126005001',
      '2412093502',
      '2412093501',
      '2412093503',
      '2413090001'
    ];
    assert.deepEqual(
      extracted.papers.map((p) => p.paperCode),
      expectedCodes
    );
    assert.equal(extracted.papers.every((p) => typeof p.paperCode === 'string'), true);

    const sem5Count = extracted.papers.filter((p) => p.semester === 5).length;
    const sem3Count = extracted.papers.filter((p) => p.semester === 3).length;
    assert.equal(sem5Count, 6);
    assert.equal(sem3Count, 2);

    assert.deepEqual(
      extracted.papers.map((p) => p.paperType),
      ['SEC', 'GE', 'GEL', 'SEC', 'DSC', 'DSC', 'DSC', 'DSE']
    );

    // Row 3 (2055092002) has corrupted Hindi font glyph (\uE90A) -> flagged for manual verification
    const hindiPaper = extracted.papers.find((p) => p.paperCode === '2055092002');
    assert.equal(hindiPaper.semester, 3);
    assert.equal(hindiPaper.needsManualVerification, true);
    assert.ok(hindiPaper.verificationWarning.length > 0);
  });

  it('runs full API upload -> extract -> temp file deletion -> match against real B.Com (Prog) Dec 2026 datesheet -> PDF timetable', async () => {
    if (!fs.existsSync(REAL_DATESHEET_PATH) || !fs.existsSync(REAL_ADMIT_CARD_PATH)) {
      return;
    }

    // 1. Admin uploads & publishes the real B.Com (Prog) December 2026 datesheet PDF
    const dsBuf = fs.readFileSync(REAL_DATESHEET_PATH);
    const dsExtract = await request(app)
      .post('/api/admin/datesheets/extract')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('pdf', dsBuf, 'BCom-Prog-December-2026.pdf');

    assert.equal(dsExtract.status, 200);
    createdFiles.push(
      path.join(env.datesheetsUploadDir, path.basename(dsExtract.body.originalPdfUrl))
    );

    const dsSave = await request(app)
      .post('/api/admin/datesheets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Date-Sheet for B.Com (Prog) — December 2026',
        university: dsExtract.body.metadata.university,
        course: dsExtract.body.metadata.course,
        courseId: String(bcomProgCourse._id),
        scheme: dsExtract.body.metadata.scheme,
        semester: 'Semester 1, 3, 5, 7',
        semestersCovered: dsExtract.body.metadata.semestersCovered,
        examinationSession: dsExtract.body.metadata.examinationSession,
        academicYear: dsExtract.body.metadata.academicYear,
        examinationType: 'Theory',
        studentCategory: 'Regular',
        studentCategories: dsExtract.body.metadata.studentCategories,
        documentNotes: dsExtract.body.documentNotes,
        originalPdfUrl: dsExtract.body.originalPdfUrl,
        originalPdfName: dsExtract.body.originalPdfName,
        status: 'published',
        verified: true,
        entries: dsExtract.body.entries
      });

    assert.equal(dsSave.status, 201);
    assert.equal(dsSave.body.examinationsCount, 20);

    // 2. Student uploads real Admit Card 24345223733.pdf without login
    const admitBuf = fs.readFileSync(REAL_ADMIT_CARD_PATH);
    const uploadRes = await request(app)
      .post('/api/admit-card/upload')
      .attach('file', admitBuf, 'Admit Card 24345223733.pdf');
    assert.equal(uploadRes.status, 200);

    const extractRes = await request(app)
      .post('/api/admit-card/extract')
      .send({ fileToken: uploadRes.body.fileToken });
    assert.equal(extractRes.status, 200);
    assert.equal(extractRes.body.extracted.papers.length, 8);

    // Ensure temporary admit card file was automatically deleted
    const jwt = require('jsonwebtoken');
    const decodedToken = jwt.decode(uploadRes.body.fileToken);
    assert.equal(
      fs.existsSync(path.join(env.tmpUploadDir, decodedToken.filename)),
      false,
      'Uploaded temporary admit card file must be deleted immediately after extraction'
    );

    // 3. Match papers against MongoDB datesheet (Nov-Dec 2026 <-> December 2026)
    const matchRes = await request(app)
      .post('/api/admit-card/match')
      .send({
        courseId: extractRes.body.extracted.studentDetails.courseId,
        semester: extractRes.body.extracted.semester,
        examinationSession: extractRes.body.extracted.studentDetails.examinationSession,
        studentCategory: 'Regular',
        papers: extractRes.body.extracted.papers
      });

    assert.equal(matchRes.status, 200);
    const tt = matchRes.body.timetable;
    assert.equal(tt.totalPapers, 8);
    assert.equal(tt.matchedCount, 4);
    assert.equal(tt.unmatchedCount, 4);

    // Chronological order verified against B.Com (Prog) Dec 2026 datesheet
    assert.deepEqual(
      tt.matchedPapers.map((p) => p.paperCode),
      ['2412093501', '2412093502', '2412093503', '2413090001']
    );
    assert.deepEqual(
      tt.matchedPapers.map((p) => new Date(p.examinationDate).toISOString().slice(0, 10)),
      ['2026-12-04', '2026-12-09', '2026-12-12', '2026-12-16']
    );
    assert.equal(
      tt.unmatchedPapers[0].message,
      'EXAM DATE NOT FOUND – PLEASE CHECK WITH THE OFFICIAL DU DATE SHEET.'
    );

    // Verify GE common datesheet cross-course + per-paper semester matching (e.g. 2274002008 Sem 5 + 2055092002 Sem 3)
    const gePdfFile = fs
      .readdirSync(env.datesheetsUploadDir)
      .find((f) => f.startsWith('generic-elective-ge-december-2026'));
    if (gePdfFile) {
      const otherCourse = activeCourses.find((c) => c.courseCode === 'OTHER-DU');
      const geBuf = fs.readFileSync(path.join(env.datesheetsUploadDir, gePdfFile));
      const geExtract = await request(app)
        .post('/api/admin/datesheets/extract')
        .set('Authorization', `Bearer ${adminToken}`)
        .attach('pdf', geBuf, 'Generic-Elective-GE-Dec-2026.pdf');
      assert.equal(geExtract.status, 200);
      createdFiles.push(
        path.join(env.datesheetsUploadDir, path.basename(geExtract.body.originalPdfUrl))
      );

      const geSave = await request(app)
        .post('/api/admin/datesheets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          title: 'Generic Elective (GE) — December 2026',
          university: 'University of Delhi',
          course: 'Generic Elective (GE)',
          courseId: String(otherCourse._id),
          scheme: 'NEP-UGCF-2022',
          semester: 'Semester 1, 3, 5, 7',
          semestersCovered: [1, 3, 5, 7],
          examinationSession: 'December 2026',
          academicYear: '2026',
          examinationType: 'Theory',
          studentCategory: 'Regular',
          studentCategories: ['Regular', 'NCWEB', 'SOL'],
          originalPdfUrl: geExtract.body.originalPdfUrl,
          originalPdfName: geExtract.body.originalPdfName,
          status: 'published',
          verified: true,
          entries: geExtract.body.entries
        });
      assert.equal(geSave.status, 201);

      const fullMatch = await request(app)
        .post('/api/admit-card/match')
        .send({
          courseId: extractRes.body.extracted.studentDetails.courseId,
          semester: extractRes.body.extracted.semester,
          examinationSession: extractRes.body.extracted.studentDetails.examinationSession,
          studentCategory: 'Regular',
          papers: extractRes.body.extracted.papers
        });
      assert.equal(fullMatch.status, 200);
      assert.equal(fullMatch.body.timetable.matchedCount, 6);
      assert.equal(fullMatch.body.timetable.unmatchedCount, 2);

      // Verify 2274002008 matched Sem 5 date (2026-12-24), NOT Sem 3 (12-22) or Sem 7 (12-19/26)
      const eduDev = fullMatch.body.timetable.matchedPapers.find(
        (p) => p.paperCode === '2274002008'
      );
      assert.equal(new Date(eduDev.examinationDate).toISOString().slice(0, 10), '2026-12-24');

      // Verify 2055092002 matched Sem 3 date (2026-12-22) even though student mainTerm is 5!
      const hindiGe = fullMatch.body.timetable.matchedPapers.find(
        (p) => p.paperCode === '2055092002'
      );
      assert.equal(new Date(hindiGe.examinationDate).toISOString().slice(0, 10), '2026-12-22');
      assert.equal(hindiGe.semester, 3);
    }

    // 4. Generate downloadable timetable PDF
    const pdfRes = await request(app)
      .post('/api/timetable/generate')
      .send({
        courseId: extractRes.body.extracted.studentDetails.courseId,
        semester: extractRes.body.extracted.semester,
        examinationSession: extractRes.body.extracted.studentDetails.examinationSession,
        studentCategory: 'Regular',
        papers: extractRes.body.extracted.papers
      });
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers['content-type'], 'application/pdf');
    assert.equal(pdfRes.body.slice(0, 4).toString(), '%PDF');
  });

  it('supports image-based admit card OCR via Tesseract.js and deletes temp image file', async () => {
    const pngBuf = buildScannedAdmitCardImageBuffer();
    const uploadRes = await request(app)
      .post('/api/admit-card/upload')
      .attach('file', pngBuf, 'admit-card.png');
    assert.equal(uploadRes.status, 200);

    const extractRes = await request(app)
      .post('/api/admit-card/extract')
      .send({ fileToken: uploadRes.body.fileToken });
    assert.equal(extractRes.status, 200);
    assert.equal(extractRes.body.extracted.extractionMethod, 'ocr-tesseract');
    assert.ok(extractRes.body.extracted.papers.some((p) => p.paperCode === '2412093501'));

    const jwt = require('jsonwebtoken');
    const decodedImgToken = jwt.decode(uploadRes.body.fileToken);
    assert.equal(
      fs.existsSync(path.join(env.tmpUploadDir, decodedImgToken.filename)),
      false
    );
  });
});
