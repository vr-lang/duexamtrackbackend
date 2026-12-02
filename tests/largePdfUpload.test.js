const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PDFDocument = require('pdfkit');
const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.USE_IN_MEMORY_DB = 'true';
process.env.JWT_SECRET = 'test-jwt-secret-key-for-du-exam-tracker';
process.env.ADMIN_EMAIL = 'admin@duexamtracker.in';
process.env.ADMIN_PASSWORD = 'TestAdminPassword!2026';
process.env.MAX_UPLOAD_MB = '30';

const { connectDatabase, disconnectDatabase } = require('../config/db');
const { ensureAdminAccount, ensureDefaultCourses } = require('../services/seedService');
const env = require('../config/env');
const app = require('../app');

function buildSizedDseDatesheetPdf(targetMinBytes) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 30, compress: false });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => {
      const baseBuf = Buffer.concat(chunks);
      if (baseBuf.length >= targetMinBytes) {
        return resolve(baseBuf);
      }
      // Append valid PDF comment padding lines before %%EOF to reach exact target byte size cleanly
      const eofIdx = baseBuf.lastIndexOf('%%EOF');
      const needed = targetMinBytes - baseBuf.length + 32;
      const line = `% ${'DU-EXAM-TRACKER-PDF-PADDING-'.repeat(3)}0000000000\n`;
      const repeatCount = Math.ceil(needed / line.length);
      const padBuf = Buffer.from(line.repeat(repeatCount), 'ascii');
      const finalBuf = Buffer.concat([
        baseBuf.slice(0, eofIdx),
        padBuf,
        baseBuf.slice(eofIdx)
      ]);
      return resolve(finalBuf);
    });
    doc.on('error', reject);

    doc.font('Helvetica-Bold').fontSize(14).text('UNIVERSITY OF DELHI', 30, 40, { align: 'center' });
    doc.fontSize(11).text('Date-Sheet for Discipline Specific Elective (DSE) Examination December 2026', 30, 62, { align: 'center' });
    doc.fontSize(10).text('(NEP-UGCF-2022) (I/III/V/VII Semester)', 30, 80, { align: 'center' });

    let y = 120;
    doc.font('Helvetica-Bold').fontSize(8.5).text(
      'DATE OF EXAM: 16TH DECEMBER, 2026 (WEDNESDAY) | SESSION: EVENING | TIME: 02:30 PM TO 05:30 PM | TYPE: DISCIPLINE SPECIFIC ELECTIVE',
      32,
      y,
      { width: 530 }
    );
    y += 28;
    doc.text('DATE OF EXAM', 32, y);
    doc.text('START TIME', 100, y);
    doc.text('SUBJECT', 165, y);
    doc.text('SEMESTER', 260, y);
    doc.text('UNIQUE PAPER CODE', 330, y);
    doc.text('DESCRIPTION', 430, y);
    y += 18;

    const dseRows = [
      ['16-12-2026', '02:30 PM', 'COMMERCE', '5', '2413090001', 'ORGANISATIONAL BEHAVIOUR'],
      ['16-12-2026', '02:30 PM', 'COMMERCE', '5', '2413090002', 'FINANCIAL MARKETS AND INSTITUTIONS'],
      ['16-12-2026', '02:30 PM', 'COMMERCE', '5', '2413090003', 'SUSTAINABILITY MARKETING']
    ];
    doc.font('Helvetica').fontSize(8.5);
    for (const r of dseRows) {
      doc.text(r[0], 32, y);
      doc.text(r[1], 100, y);
      doc.text(r[2], 165, y);
      doc.text(r[3], 260, y);
      doc.text(r[4], 330, y);
      doc.text(r[5], 430, y);
      y += 16;
    }

    doc.end();
  });
}

describe('Large DU Datesheet PDF Upload Limit (30 MB) Tests', () => {
  let adminToken = '';
  let bcomProgCourse = null;
  const createdFiles = [];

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
    for (const f of createdFiles) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch (_e) {
        // ignore
      }
    }
    await disconnectDatabase();
  });

  it('uploads and extracts a 5 MB PDF successfully', async () => {
    const buf5 = await buildSizedDseDatesheetPdf(5 * 1024 * 1024 + 1024);
    assert.ok(buf5.length > 5 * 1024 * 1024);

    const res = await request(app)
      .post('/api/admin/datesheets/extract')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('pdf', buf5, 'dse-5mb.pdf');

    assert.equal(res.status, 200);
    assert.equal(res.body.entries.length, 3);
    createdFiles.push(path.join(env.datesheetsUploadDir, path.basename(res.body.originalPdfUrl)));
  });

  it('uploads and extracts a 10 MB PDF successfully', async () => {
    const buf10 = await buildSizedDseDatesheetPdf(10 * 1024 * 1024 + 1024);
    assert.ok(buf10.length > 10 * 1024 * 1024);

    const res = await request(app)
      .post('/api/admin/datesheets/extract')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('pdf', buf10, 'dse-10mb.pdf');

    assert.equal(res.status, 200);
    assert.equal(res.body.entries.length, 3);
    createdFiles.push(path.join(env.datesheetsUploadDir, path.basename(res.body.originalPdfUrl)));
  });

  it('uploads, extracts, and persists a 16 MB DSE datesheet PDF in MongoDB', async () => {
    const buf16 = await buildSizedDseDatesheetPdf(16 * 1024 * 1024 + 4096);
    assert.ok(buf16.length > 16 * 1024 * 1024);

    const extractRes = await request(app)
      .post('/api/admin/datesheets/extract')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('pdf', buf16, 'dse-december-2026-16mb.pdf');

    assert.equal(extractRes.status, 200);
    assert.equal(extractRes.body.entries.length, 3);
    assert.equal(extractRes.body.entries[0].paperCode, '2413090001');
    createdFiles.push(
      path.join(env.datesheetsUploadDir, path.basename(extractRes.body.originalPdfUrl))
    );

    const saveRes = await request(app)
      .post('/api/admin/datesheets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'DSE Datesheet December 2026 (16 MB)',
        university: 'University of Delhi',
        course: 'B.Com (Prog) DSE',
        courseId: String(bcomProgCourse._id),
        scheme: 'NEP-UGCF-2022',
        semester: 'Semester 5',
        semestersCovered: [5],
        examinationSession: 'December 2026',
        academicYear: '2026',
        examinationType: 'Theory',
        studentCategory: 'Regular',
        studentCategories: ['Regular', 'NCWEB', 'SOL'],
        originalPdfUrl: extractRes.body.originalPdfUrl,
        originalPdfName: extractRes.body.originalPdfName,
        status: 'published',
        verified: true,
        entries: extractRes.body.entries
      });

    assert.equal(saveRes.status, 201);
    assert.equal(saveRes.body.examinationsCount, 3);

    const searchRes = await request(app).get('/api/examinations/search?paperCode=2413090002');
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.body.examinations.length, 1);
  });

  it('uploads and extracts a 25 MB PDF successfully', async () => {
    const buf25 = await buildSizedDseDatesheetPdf(25 * 1024 * 1024 + 4096);
    assert.ok(buf25.length > 25 * 1024 * 1024);

    const res = await request(app)
      .post('/api/admin/datesheets/extract')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('pdf', buf25, 'dse-25mb.pdf');

    assert.equal(res.status, 200);
    assert.equal(res.body.entries.length, 3);
    createdFiles.push(path.join(env.datesheetsUploadDir, path.basename(res.body.originalPdfUrl)));
  });

  it('rejects PDFs larger than 30 MB and invalid/corrupted PDFs with proper error messages', async () => {
    const over30 = Buffer.alloc(30 * 1024 * 1024 + 1024, 0x25); // > 30 MB
    const overRes = await request(app)
      .post('/api/admin/datesheets/extract')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('pdf', over30, 'too-big-31mb.pdf');

    assert.equal(overRes.status, 413);
    assert.equal(overRes.body.message, 'File size exceeds the maximum limit of 30 MB.');

    // Invalid non-PDF file extension/mime
    const txtRes = await request(app)
      .post('/api/admin/datesheets/extract')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('pdf', Buffer.from('plain text'), 'fake.txt');
    assert.equal(txtRes.status, 400);
    assert.equal(txtRes.body.message, 'Please upload a valid PDF file.');

    // Spoofed .pdf without %PDF- magic header
    const spoofRes = await request(app)
      .post('/api/admin/datesheets/extract')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('pdf', Buffer.from('not actually a pdf'), 'spoof.pdf');
    assert.equal(spoofRes.status, 400);
    assert.equal(spoofRes.body.message, 'Please upload a valid PDF file.');

    // Corrupted PDF with %PDF- magic header
    const corruptRes = await request(app)
      .post('/api/admin/datesheets/extract')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('pdf', Buffer.from('%PDF-1.4\ncorrupted-binary-body'), 'corrupt.pdf');
    assert.equal(corruptRes.status, 422);
    assert.equal(corruptRes.body.message, 'Unable to extract the datesheet. Please check the PDF.');
  });
});
