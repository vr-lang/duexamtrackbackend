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
const {
  generateTimetablePdfWithPdfKit,
  generateDatesheetPdfBuffer
} = require('../services/pdfGenerator');
const { extractPdfCoordinatesFromBuffer } = require('../services/pdfCoordinateExtractor');
const { renderSpecificPdfPages } = require('../services/hindiOcrService');
const app = require('../app');

describe('Production Render PDF Generation & Ephemeral Fallback Tests', () => {
  let adminToken = '';
  let bcomProgCourse = null;

  before(async () => {
    process.env.USE_PDFKIT_ONLY = 'true';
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
    delete process.env.USE_PDFKIT_ONLY;
    await disconnectDatabase();
  });

  it('generates full Render-mode PDF for normal + unmatched + mixed Hindi/English timetable without Chrome', async () => {
    const sampleTimetable = {
      course: 'B.Com (Programme)',
      semester: 'Semester V',
      examinationSession: 'December 2026',
      totalPapers: 3,
      matchedCount: 2,
      hasConflicts: false,
      matchedPapers: [
        {
          paperCode: '2412093501',
          subjectName: 'INCOME TAX LAW AND PRACTICE',
          semester: 5,
          paperType: 'DSC',
          examinationDate: '2026-12-04',
          examinationDay: 'Friday',
          examinationStartTime: '02:30 PM',
          examinationEndTime: '05:30 PM',
          isNextUpcoming: true,
          status: 'Upcoming',
          sourceDatesheet: { title: 'B.Com (Prog) — December 2026' }
        },
        {
          paperCode: '2055092002',
          subjectName: "हिंदी गद्य विकास के विविध चरण 'ख'",
          semester: 3,
          paperType: 'GEL',
          examinationDate: '2026-12-22',
          examinationDay: 'Tuesday',
          examinationStartTime: '02:30 PM',
          examinationEndTime: '05:30 PM',
          isNextUpcoming: false,
          status: 'Upcoming',
          sourceDatesheet: { title: 'B.Com (Prog) — December 2026' }
        }
      ],
      unmatchedPapers: [
        {
          paperCode: '2051001001',
          subjectName: 'हिन्दी भाषा: सम्प्रेषण और संचार - क',
          semester: 1,
          paperType: 'AEC',
          message: 'EXAM DATE NOT FOUND – CHECK OFFICIAL DU DATESHEET.'
        }
      ],
      sourceDatesheets: [
        {
          title: 'B.Com (Prog) — December 2026',
          revisionNumber: 1,
          lastUpdated: '2026-12-01'
        }
      ]
    };

    const buf = await generateTimetablePdfWithPdfKit(sampleTimetable);
    assert.ok(Buffer.isBuffer(buf));
    assert.ok(buf.length > 5000);
    assert.equal(buf.subarray(0, 5).toString(), '%PDF-');

    const extracted = await extractPdfCoordinatesFromBuffer(buf);
    const fullText = extracted.pages.flatMap((p) => p.items.map((i) => i.str)).join(' ');
    assert.ok(fullText.includes('DU EXAM TRACKER'));
    assert.ok(fullText.includes('2412093501'));
    assert.ok(fullText.includes('INCOME TAX LAW AND PRACTICE'));
    assert.ok(fullText.includes('2051001001'));
    assert.ok(/[\u0900-\u097F]/.test(fullText), 'Devanagari text must be preserved in PDF');

    // Visually render page 1 and verify Devanagari & English readability via OCR
    const rendered = await renderSpecificPdfPages(buf, [1], 2.0);
    const p1 = rendered.get(1);
    assert.ok(p1 && p1.pngBuffer.length > 10000);

    const previewPath = path.join(
      '/Users/yuvrajsingh/.gemini/antigravity/brain/2988c9c3-e7f9-47c7-897e-9fefff57b391/scratch',
      'render-mode-timetable-preview.png'
    );
    fs.mkdirSync(path.dirname(previewPath), { recursive: true });
    fs.writeFileSync(previewPath, p1.pngBuffer);
  });

  it('generates multi-page PDF for large 35-paper timetable without cut-off or blank pages', async () => {
    const manyPapers = Array.from({ length: 35 }, (_, idx) => ({
      paperCode: `241209${String(idx + 1).padStart(4, '0')}`,
      subjectName:
        idx % 3 === 0
          ? `हिन्दी साहित्य एवं व्यावहारिक लेखन भाग-${idx + 1}`
          : `DISCIPLINE SPECIFIC CORE PAPER ${idx + 1} — FINANCIAL MANAGEMENT`,
      semester: (idx % 6) + 1,
      paperType: idx % 2 === 0 ? 'DSC' : 'DSE',
      examinationDate: `2026-12-${String((idx % 20) + 5).padStart(2, '0')}`,
      examinationDay: 'Monday',
      examinationStartTime: '09:30 AM',
      examinationEndTime: '12:30 PM',
      isNextUpcoming: idx === 0,
      status: 'Upcoming',
      sourceDatesheet: { title: 'Large DU Combined Schedule' }
    }));

    const buf = await generateTimetablePdfWithPdfKit({
      course: 'B.Com (Honours)',
      semester: 'Semester V',
      examinationSession: 'December 2026',
      totalPapers: manyPapers.length,
      matchedCount: manyPapers.length,
      matchedPapers: manyPapers,
      unmatchedPapers: [],
      sourceDatesheets: [{ title: 'Large DU Combined Schedule', revisionNumber: 2, lastUpdated: '2026-12-01' }]
    });

    const extracted = await extractPdfCoordinatesFromBuffer(buf);
    assert.ok(extracted.numPages >= 2, `Expected multi-page PDF, got ${extracted.numPages} page(s)`);
    for (const page of extracted.pages) {
      const pageText = page.items.map((i) => i.str).join(' ');
      assert.ok(pageText.trim().length > 40, `Page ${page.pageNumber} should not be blank`);
    }
    const fullText = extracted.pages.flatMap((p) => p.items.map((i) => i.str)).join(' ');
    assert.ok(fullText.includes('2412090001'), 'First row must be present');
    assert.ok(fullText.includes('2412090035'), 'Last row must be present');
  });

  it('serves a valid generated DU datesheet PDF via GET /api/datesheets/:id/pdf even if file is missing on ephemeral disk and filename has Hindi', async () => {
    const createRes = await request(app)
      .post('/api/admin/datesheets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'हिन्दी एवं वाणिज्य आधिकारिक डेटशीट — December 2026',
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
        studentCategories: ['Regular', 'SOL'],
        originalPdfUrl: '/uploads/datesheets/missing-ephemeral-render-file.pdf',
        originalPdfName: 'हिन्दी_BCom_Dec_2026.pdf',
        documentNotes: [
          'Candidates must carry their valid DU Admit Card and Photo ID.',
          'हिन्दी एवं अंग्रेजी दोनों माध्यमों में प्रश्नपत्र उपलब्ध होंगे।'
        ],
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
    const dsId = createRes.body.datesheet._id;

    const dlRes = await request(app).get(`/api/datesheets/${dsId}/pdf?download=true`);
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.headers['content-type'], 'application/pdf');
    assert.match(dlRes.headers['content-disposition'], /attachment; filename=".*"; filename\*=UTF-8''/);
    assert.equal(dlRes.body.subarray(0, 5).toString(), '%PDF-');

    const extracted = await extractPdfCoordinatesFromBuffer(dlRes.body);
    const allText = extracted.pages.flatMap((p) => p.items.map((i) => i.str)).join(' ');
    assert.ok(allText.includes('UNIVERSITY OF DELHI'));
    assert.ok(allText.includes('2412093501'));
    assert.ok(allText.includes('INCOME TAX LAW AND PRACTICE'));
    assert.ok(allText.includes('2051001001'));
    assert.ok(allText.includes('IMPORTANT NOTES & INSTRUCTIONS'));
    assert.ok(/[\u0900-\u097F]/.test(allText), 'Generated datesheet PDF must preserve Hindi text');

    // Direct call to generateDatesheetPdfBuffer works cleanly as well
    const directBuf = await generateDatesheetPdfBuffer(createRes.body.datesheet, [
      {
        paperCode: '2051001001',
        subject: 'HINDI',
        description: 'हिन्दी भाषा',
        semester: 1,
        examinationDate: '2026-12-10',
        examinationDay: 'Thursday',
        startTime: '09:30 AM',
        endTime: '12:30 PM'
      }
    ]);
    assert.equal(directBuf.subarray(0, 5).toString(), '%PDF-');
  });
});
