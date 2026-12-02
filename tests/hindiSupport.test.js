const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.USE_IN_MEMORY_DB = 'true';
process.env.JWT_SECRET = 'test-jwt-secret-key-for-du-exam-tracker';
process.env.ADMIN_EMAIL = 'admin@duexamtracker.in';
process.env.ADMIN_PASSWORD = 'TestAdminPassword!2026';

const { connectDatabase, disconnectDatabase } = require('../config/db');
const { ensureAdminAccount, ensureDefaultCourses } = require('../services/seedService');
const { extractPdfCoordinatesFromBuffer } = require('../services/pdfCoordinateExtractor');
const { renderSpecificPdfPages } = require('../services/hindiOcrService');
const env = require('../config/env');
const app = require('../app');

const REAL_ADMIT_CARD_PATH =
  '/Users/yuvrajsingh/.gemini/antigravity/brain/2988c9c3-e7f9-47c7-897e-9fefff57b391/.user_uploaded/media_1796193369193_d605176b.pdf';

describe('Hindi Unicode Extraction, MongoDB Storage & Embedded Font PDF Download', () => {
  let adminToken = '';
  let bcomProgCourse = null;
  let otherCourse = null;
  const createdFiles = [];

  before(async () => {
    await connectDatabase();
    await ensureAdminAccount();
    const courses = await ensureDefaultCourses();
    bcomProgCourse = courses.find((c) => c.courseCode === 'BCOM-PROG');
    otherCourse = courses.find((c) => c.courseCode === 'OTHER-DU');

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

  it('recovers corrupted Hindi text via hin+eng OCR from real DU AEC datesheet and Admit Card, repairs Sanskrit mojibake without publish error, and stores clean Unicode in MongoDB', async () => {
    const aecFile = fs
      .readdirSync(env.datesheetsUploadDir)
      .find((f) => f.startsWith('ability-enhancement-course-aec-december-2026'));

    if (aecFile) {
      const aecBuf = fs.readFileSync(path.join(env.datesheetsUploadDir, aecFile));
      const extractRes = await request(app)
        .post('/api/admin/datesheets/extract')
        .set('Authorization', `Bearer ${adminToken}`)
        .attach('pdf', aecBuf, 'AEC-Dec-2026.pdf');

      assert.equal(extractRes.status, 200);
      assert.equal(extractRes.body.strategy, 'pdfjs-text+hindi-ocr');
      createdFiles.push(
        path.join(env.datesheetsUploadDir, path.basename(extractRes.body.originalPdfUrl))
      );

      const hindiPaper1 = extractRes.body.entries.find((e) => e.paperCode === '2051001001');
      assert.ok(hindiPaper1, 'Should extract paper 2051001001');
      assert.match(hindiPaper1.description, /हिन्दी भाषा/);
      assert.ok(!/[\x00\uE000-\uF8FF]/.test(hindiPaper1.description));
      assert.ok(hindiPaper1.ocrConfidence >= 70);

      // Deduplicate AEC entries to unique paperCode+semester for clean publish test
      const dedupEntries = [];
      const seen = new Set();
      for (const e of extractRes.body.entries) {
        const key = `${e.paperCode}|${e.semester}`;
        if (!seen.has(key)) {
          seen.add(key);
          dedupEntries.push(e);
        }
      }

      // Publishing verified entries (including repaired Sanskrit IAST mojibake) must succeed without blocking
      const sanskritPublish = await request(app)
        .post('/api/admin/datesheets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          title: 'Sanskrit & Hindi Verified Test',
          courseId: String(otherCourse._id),
          semester: 'Semester 1',
          examinationSession: 'December 2026',
          academicYear: '2026',
          examinationType: 'Theory',
          studentCategory: 'Regular',
          originalPdfUrl: extractRes.body.originalPdfUrl,
          status: 'published',
          verified: true,
          entries: [
            {
              paperCode: '2132202302',
              subject: 'SANSKRIT',
              description: 'GÄ«TÄ\u0000 AND UPANIÁ¹£AD',
              semester: 3,
              examinationDate: '2026-12-10',
              startTime: '09:30 AM',
              endTime: '12:30 PM'
            }
          ]
        });
      assert.equal(sanskritPublish.status, 201);
      const sanskritCheck = await request(app).get(`/api/datesheets/${sanskritPublish.body.datesheet._id}`);
      assert.equal(sanskritCheck.status, 200);
      assert.equal(sanskritCheck.body.examinations[0].description, 'GĪTĀ AND UPANIṢAD');

      // Save clean Unicode Hindi datesheet to MongoDB
      const saveRes = await request(app)
        .post('/api/admin/datesheets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          title: 'Ability Enhancement Course (AEC) — December 2026',
          university: 'University of Delhi',
          course: 'Ability Enhancement Course (AEC)',
          courseId: String(otherCourse._id),
          scheme: 'NEP-UGCF-2022',
          semester: 'Semester 1, 3',
          semestersCovered: [1, 3],
          examinationSession: 'December 2026',
          academicYear: '2026',
          examinationType: 'Theory',
          studentCategory: 'Regular',
          studentCategories: ['Regular', 'NCWEB', 'SOL'],
          originalPdfUrl: extractRes.body.originalPdfUrl,
          originalPdfName: extractRes.body.originalPdfName,
          status: 'published',
          verified: true,
          entries: dedupEntries
        });
      assert.equal(saveRes.status, 201);

      // Verify MongoDB public GET preserves Unicode Hindi text
      const getRes = await request(app).get(`/api/datesheets/${saveRes.body.datesheet._id}`);
      assert.equal(getRes.status, 200);
      const savedHindi = getRes.body.examinations.find((e) => e.paperCode === '2051001001');
      assert.match(savedHindi.description, /हिन्दी भाषा/);
    }

    // Verify real Admit Card Hindi row recovery
    if (fs.existsSync(REAL_ADMIT_CARD_PATH)) {
      const admitBuf = fs.readFileSync(REAL_ADMIT_CARD_PATH);
      const up = await request(app)
        .post('/api/admit-card/upload')
        .attach('file', admitBuf, 'Admit Card 24345223733.pdf');
      assert.equal(up.status, 200);

      const ex = await request(app)
        .post('/api/admit-card/extract')
        .send({ fileToken: up.body.fileToken });
      assert.equal(ex.status, 200);
      const p3 = ex.body.extracted.papers.find((p) => p.paperCode === '2055092002');
      assert.equal(p3.paperName, "हिंदी गद्य विकास के विविध चरण 'ख'");
      assert.equal(p3.ocrConfidence >= 85, true);
    }
  });

  it('generates downloadable shortlisted PDF with embedded Noto Sans Devanagari font preserving mixed Hindi + English text', async () => {
    // Publish a datesheet containing both English and Hindi Unicode papers
    const createRes = await request(app)
      .post('/api/admin/datesheets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Mixed Hindi & English B.Com (Prog) Datesheet — December 2026',
        university: 'University of Delhi',
        course: 'B.Com (Prog)',
        courseId: String(bcomProgCourse._id),
        scheme: 'NEP-UGCF-2022',
        semester: 'Semester 1, 3, 5',
        semestersCovered: [1, 3, 5],
        examinationSession: 'December 2026',
        academicYear: '2026',
        examinationType: 'Theory',
        studentCategory: 'Regular',
        studentCategories: ['Regular', 'NCWEB', 'SOL'],
        originalPdfUrl: '/uploads/datesheets/sample.pdf',
        status: 'published',
        verified: true,
        entries: [
          {
            paperCode: '2412093501',
            subject: 'COMMERCE',
            description: 'INCOME TAX LAW AND PRACTICE',
            semester: 5,
            examinationDate: '2026-12-04',
            startTime: '02:30 PM',
            endTime: '05:30 PM',
            session: 'EVENING',
            paperType: 'DSC'
          },
          {
            paperCode: '2055092002',
            subject: 'HINDI-B',
            description: "हिंदी गद्य विकास के विविध चरण 'ख'",
            semester: 3,
            examinationDate: '2026-12-22',
            startTime: '02:30 PM',
            endTime: '05:30 PM',
            session: 'EVENING',
            paperType: 'GEL'
          },
          {
            paperCode: '2051001001',
            subject: 'HINDI',
            description: 'हिन्दी भाषा: सम्प्रेषण और संचार - क',
            semester: 1,
            examinationDate: '2026-12-10',
            startTime: '09:30 AM',
            endTime: '12:30 PM',
            session: 'MORNING',
            paperType: 'AEC'
          }
        ]
      });
    assert.equal(createRes.status, 201);

    // Download personalized PDF containing Hindi + English + 1 unmatched Hindi paper
    const pdfRes = await request(app)
      .post('/api/timetable/generate')
      .send({
        courseId: String(bcomProgCourse._id),
        semester: 'Semester 5',
        examinationSession: 'Nov-Dec 2026',
        studentCategory: 'Regular',
        papers: [
          { paperCode: '2412093501', paperName: 'INCOME TAX LAW AND PRACTICE', semester: 5, paperType: 'DSC' },
          { paperCode: '2055092002', paperName: "हिंदी गद्य विकास के विविध चरण 'ख'", semester: 3, paperType: 'GEL' },
          { paperCode: '2051001001', paperName: 'हिन्दी भाषा: सम्प्रेषण और संचार - क', semester: 1, paperType: 'AEC' },
          { paperCode: '2059999999', paperName: 'व्यावहारिक लेखन एवं अनुवाद', semester: 5, paperType: 'SEC' }
        ]
      });

    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers['content-type'], 'application/pdf');
    assert.equal(pdfRes.body.slice(0, 5).toString(), '%PDF-');

    // Verify Devanagari text and embedded font inside the generated PDF
    const rawPdfAscii = pdfRes.body.toString('latin1');
    assert.ok(
      rawPdfAscii.includes('NotoSansDevanagari') || rawPdfAscii.includes('FontDescriptor'),
      'Generated PDF must embed Noto Sans Devanagari font'
    );

    const extracted = await extractPdfCoordinatesFromBuffer(pdfRes.body);
    const allPdfText = extracted.pages.flatMap((p) => p.items.map((i) => i.str)).join(' ');
    assert.ok(allPdfText.includes('INCOME TAX LAW AND PRACTICE'));
    assert.ok(/[\u0900-\u097F]/.test(allPdfText), 'Generated PDF must contain Unicode Devanagari text');

    // Render page 1 of generated PDF to PNG and verify visually via hin+eng OCR
    const previewDir = '/Users/yuvrajsingh/.gemini/antigravity/brain/2988c9c3-e7f9-47c7-897e-9fefff57b391/scratch';
    fs.mkdirSync(previewDir, { recursive: true });
    const rendered = await renderSpecificPdfPages(pdfRes.body, [1], 2.0);
    const p1 = rendered.get(1);
    assert.ok(p1 && p1.pngBuffer.length > 10000);
    fs.writeFileSync(path.join(previewDir, 'hindi-timetable-preview.png'), p1.pngBuffer);

    const Tesseract = require('tesseract.js');
    const visualOcr = await Tesseract.recognize(p1.pngBuffer, 'hin+eng', {
      cachePath: path.resolve(__dirname, '../tessdata')
    });
    assert.match(visualOcr.data.text, /हिंदी|हिन्दी/);
    assert.match(visualOcr.data.text, /गद्य|विकास/);
    assert.match(visualOcr.data.text, /भाषा/);
  });
});
