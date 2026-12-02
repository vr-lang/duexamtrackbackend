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

const { connectDatabase, disconnectDatabase } = require('../config/db');
const { ensureAdminAccount, ensureDefaultCourses } = require('../services/seedService');
const env = require('../config/env');
const app = require('../app');

function createTestPdfBuffer(lines) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.font('Helvetica').fontSize(11);
    for (const line of lines) {
      doc.text(line);
      doc.moveDown(0.3);
    }
    doc.end();
  });
}

describe('DU Exam Tracker Full-Stack API Integration Tests', () => {
  let adminToken = '';
  let bcomHonsCourse = null;
  let baProgCourse = null;
  let createdDatesheetId = '';
  const createdFiles = [];

  before(async () => {
    await connectDatabase();
    await ensureAdminAccount();
    const courses = await ensureDefaultCourses();
    bcomHonsCourse = courses.find((c) => c.courseCode === 'BCOM-HONS');
    baProgCourse = courses.find((c) => c.courseCode === 'BA-PROG');
    assert.ok(bcomHonsCourse, 'Default B.Com Honours course should exist');
    assert.ok(baProgCourse, 'Default B.A. Programme course should exist');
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

  it('rejects unauthenticated requests to protected admin endpoints', async () => {
    const res = await request(app).get('/api/admin/dashboard');
    assert.equal(res.status, 401);
  });

  it('authenticates admin via JWT login', async () => {
    const badRes = await request(app)
      .post('/api/admin/login')
      .send({ email: process.env.ADMIN_EMAIL, password: 'wrong-password' });
    assert.equal(badRes.status, 401);

    const res = await request(app)
      .post('/api/admin/login')
      .send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.body.token);
    adminToken = res.body.token;
  });

  it('extracts datesheet PDF, saves as draft (hidden from public), then publishes', async () => {
    const pdfBuf = await createTestPdfBuffer([
      'UNIVERSITY OF DELHI',
      'Date Sheet for B.Com (Hons.) Semester IV May-June 2026',
      '12.12.2026 09:30 AM - 12:30 PM 2412082401 Cost Accounting',
      '16.12.2026 09:30 AM - 12:30 PM 2412082402 Business Mathematics'
    ]);

    const extractRes = await request(app)
      .post('/api/admin/datesheets/extract')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('pdf', pdfBuf, 'bcom-hons-sem4.pdf');

    assert.equal(extractRes.status, 200);
    assert.equal(extractRes.body.success, true);
    assert.ok(extractRes.body.originalPdfUrl);
    createdFiles.push(
      path.join(env.datesheetsUploadDir, path.basename(extractRes.body.originalPdfUrl))
    );
    assert.equal(extractRes.body.entries.length, 2);
    assert.equal(extractRes.body.entries[0].paperCode, '2412082401');

    // Save as draft first
    const createRes = await request(app)
      .post('/api/admin/datesheets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'B.Com Honours Sem IV Theory Datesheet',
        courseId: bcomHonsCourse._id,
        semester: 'Semester IV',
        examinationSession: 'May-June 2026',
        academicYear: '2025-2026',
        examinationType: 'Theory',
        studentCategory: 'Regular',
        originalPdfUrl: extractRes.body.originalPdfUrl,
        originalPdfName: 'bcom-hons-sem4.pdf',
        publicationDate: '2026-04-15',
        status: 'draft',
        entries: extractRes.body.entries
      });

    assert.equal(createRes.status, 201);
    createdDatesheetId = createRes.body.datesheet._id;
    assert.equal(createRes.body.datesheet.status, 'draft');

    // Public list should NOT expose draft datesheets
    const pubBefore = await request(app).get('/api/datesheets');
    assert.equal(pubBefore.status, 200);
    assert.equal(pubBefore.body.datesheets.length, 0);

    // Publish datesheet
    const pubRes = await request(app)
      .post(`/api/admin/datesheets/${createdDatesheetId}/publish`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'published' });
    assert.equal(pubRes.status, 200);
    assert.equal(pubRes.body.datesheet.status, 'published');

    // Now public list should show it
    const pubAfter = await request(app).get('/api/datesheets');
    assert.equal(pubAfter.status, 200);
    assert.equal(pubAfter.body.datesheets.length, 1);
  });

  it('revises an existing datesheet PDF and preserves revision history', async () => {
    const revPdfBuf = await createTestPdfBuffer([
      'UNIVERSITY OF DELHI - REVISED',
      '14.12.2026 09:30 AM - 12:30 PM 2412082401 Cost Accounting',
      '18.12.2026 09:30 AM - 12:30 PM 2412082402 Business Mathematics'
    ]);

    const revRes = await request(app)
      .put(`/api/admin/datesheets/${createdDatesheetId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .field('revisionNote', 'Updated exam dates per DU notice')
      .field(
        'entries',
        JSON.stringify([
          {
            paperCode: '2412082401',
            subjectName: 'Cost Accounting',
            examinationDate: '2026-12-14',
            examinationStartTime: '09:30 AM',
            examinationEndTime: '12:30 PM'
          },
          {
            paperCode: '2412082402',
            subjectName: 'Business Mathematics',
            examinationDate: '2026-12-18',
            examinationStartTime: '09:30 AM',
            examinationEndTime: '12:30 PM'
          }
        ])
      )
      .attach('pdf', revPdfBuf, 'bcom-hons-sem4-revised.pdf');

    assert.equal(revRes.status, 200);
    assert.equal(revRes.body.datesheet.revisionNumber, 2);
    assert.equal(revRes.body.datesheet.isRevised, true);
    assert.equal(revRes.body.datesheet.revisionHistory.length, 2);
    createdFiles.push(
      path.join(env.datesheetsUploadDir, path.basename(revRes.body.datesheet.originalPdfUrl))
    );
  });

  it('uploads student admit card PDF, extracts info, and deletes temp file immediately', async () => {
    const admitPdf = await createTestPdfBuffer([
      'UNIVERSITY OF DELHI — ADMIT CARD',
      'Course: B.Com Honours',
      'Semester: IV',
      'Examination Session: May-June 2026',
      '1. 2412082401 Cost Accounting',
      '2. 2412082402 Business Mathematics',
      '3. 9999999999 Unlisted Elective Paper'
    ]);

    const uploadRes = await request(app)
      .post('/api/admit-card/upload')
      .attach('file', admitPdf, 'student-admit-card.pdf');

    assert.equal(uploadRes.status, 200);
    assert.ok(uploadRes.body.fileToken);

    const extractRes = await request(app)
      .post('/api/admit-card/extract')
      .send({ fileToken: uploadRes.body.fileToken });

    assert.equal(extractRes.status, 200);
    assert.equal(extractRes.body.extracted.courseId, String(bcomHonsCourse._id));
    assert.equal(extractRes.body.extracted.semester, 'Semester IV');
    assert.ok(extractRes.body.extracted.subjects.some((s) => s.paperCode === '2412082401'));

    // Ensure our temporary admit card PDF was immediately deleted
    const jwt = require('jsonwebtoken');
    const decoded = jwt.decode(uploadRes.body.fileToken);
    assert.equal(
      fs.existsSync(path.join(env.tmpUploadDir, decoded.filename)),
      false,
      'Temporary admit card file must be deleted after extraction'
    );
  });

  it('matches exact paper codes, separates unmatched papers, avoids unrelated course matches, and flags conflicts', async () => {
    // 1. Match for B.Com Honours Sem IV
    const matchRes = await request(app)
      .post('/api/admit-card/match')
      .send({
        courseId: String(bcomHonsCourse._id),
        semester: 'Semester IV',
        examinationSession: 'May-June 2026',
        subjects: [
          { paperCode: '2412082402', subjectName: 'Business Mathematics' },
          { paperCode: '2412082401', subjectName: 'Cost Accounting' },
          { paperCode: '9999999999', subjectName: 'Unlisted Elective Paper' }
        ]
      });

    assert.equal(matchRes.status, 200);
    const tt = matchRes.body.timetable;
    assert.equal(tt.matchedCount, 2);
    assert.equal(tt.unmatchedCount, 1);
    // Chronological order: 2412082401 (Dec 14) before 2412082402 (Dec 18)
    assert.equal(tt.matchedPapers[0].paperCode, '2412082401');
    assert.equal(tt.matchedPapers[0].isNextUpcoming, true);
    assert.equal(tt.matchedPapers[1].paperCode, '2412082402');
    assert.equal(
      tt.unmatchedPapers[0].message,
      'EXAM DATE NOT FOUND – PLEASE CHECK WITH THE OFFICIAL DU DATE SHEET.'
    );

    // 2. Unrelated course should NOT match B.Com Honours paper code
    const wrongCourseRes = await request(app)
      .post('/api/admit-card/match')
      .send({
        courseId: String(baProgCourse._id),
        semester: 'Semester IV',
        examinationSession: 'May-June 2026',
        subjects: [{ paperCode: '2412082401', subjectName: 'Cost Accounting' }]
      });
    assert.equal(wrongCourseRes.status, 200);
    assert.equal(wrongCourseRes.body.timetable.matchedCount, 0);
    assert.equal(wrongCourseRes.body.timetable.unmatchedCount, 1);

    // 3. Conflicting published datesheets should flag conflict rather than silently picking one
    const conflictPdf = await createTestPdfBuffer(['CONFLICT DATESHEET']);
    const conflictCreate = await request(app)
      .post('/api/admin/datesheets')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('title', 'Alternative B.Com Honours Sem IV Schedule')
      .field('courseId', String(bcomHonsCourse._id))
      .field('semester', 'Semester IV')
      .field('examinationSession', 'May-June 2026')
      .field('academicYear', '2025-2026')
      .field('examinationType', 'Theory')
      .field('studentCategory', 'Regular')
      .field('publicationDate', '2026-04-20')
      .field('status', 'published')
      .field('verified', 'true')
      .field(
        'entries',
        JSON.stringify([
          {
            paperCode: '2412082401',
            subjectName: 'Cost Accounting',
            examinationDate: '2026-12-21',
            examinationStartTime: '02:30 PM',
            examinationEndTime: '05:30 PM'
          }
        ])
      )
      .attach('pdf', conflictPdf, 'conflict.pdf');

    assert.equal(conflictCreate.status, 201);
    createdFiles.push(
      path.join(env.datesheetsUploadDir, path.basename(conflictCreate.body.datesheet.originalPdfUrl))
    );

    const conflictMatch = await request(app)
      .post('/api/admit-card/match')
      .send({
        courseId: String(bcomHonsCourse._id),
        semester: 'Semester IV',
        examinationSession: 'May-June 2026',
        subjects: [{ paperCode: '2412082401', subjectName: 'Cost Accounting' }]
      });
    assert.equal(conflictMatch.status, 200);
    assert.equal(conflictMatch.body.timetable.hasConflicts, true);
    assert.equal(conflictMatch.body.timetable.matchedPapers[0].hasConflict, true);
    assert.equal(conflictMatch.body.timetable.matchedPapers[0].conflictingOptions.length, 2);

    // 4. Timetable PDF generation returns valid PDF binary
    const pdfGenRes = await request(app)
      .post('/api/timetable/generate')
      .send({
        courseId: String(bcomHonsCourse._id),
        semester: 'Semester IV',
        examinationSession: 'May-June 2026',
        subjects: [
          { paperCode: '2412082401', subjectName: 'Cost Accounting' },
          { paperCode: '9999999999', subjectName: 'Unlisted Elective Paper' }
        ]
      });
    assert.equal(pdfGenRes.status, 200);
    assert.equal(pdfGenRes.headers['content-type'], 'application/pdf');
    assert.ok(pdfGenRes.body.slice(0, 4).toString() === '%PDF');
  });

  it('supports public examination search and admin dashboard stats', async () => {
    const searchRes = await request(app).get('/api/examinations/search?q=2412082401');
    assert.equal(searchRes.status, 200);
    assert.ok(searchRes.body.examinations.length >= 1);

    const dashRes = await request(app)
      .get('/api/admin/dashboard')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(dashRes.status, 200);
    assert.ok(dashRes.body.stats.totalDatesheets >= 2);
    assert.ok(dashRes.body.stats.publishedDatesheets >= 2);
    assert.ok(dashRes.body.stats.totalAdmitCardsTested >= 1);
    assert.ok(dashRes.body.stats.totalTimetablesGenerated >= 1);
    assert.ok(dashRes.body.stats.lastAdmitCardTestedAt);
    assert.ok(dashRes.body.recentActivity.length >= 1);
  });

  it('rejects invalid admit card file types and supports Course/Subject/Session CRUD & datesheet delete', async () => {
    // Reject .txt upload on admit card endpoint
    const badFileRes = await request(app)
      .post('/api/admit-card/upload')
      .attach('file', Buffer.from('not a pdf or image'), 'malicious.txt');
    assert.equal(badFileRes.status, 400);

    // Course CRUD
    const cCreate = await request(app)
      .post('/api/admin/courses')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        courseName: 'BMS (Test)',
        courseCode: 'BMS-TEST',
        description: 'Bachelor of Management Studies'
      });
    assert.equal(cCreate.status, 201);
    const createdCourseId = cCreate.body.course._id;

    const cUpdate = await request(app)
      .put(`/api/admin/courses/${createdCourseId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'inactive' });
    assert.equal(cUpdate.status, 200);
    assert.equal(cUpdate.body.course.status, 'inactive');

    // Subject CRUD
    const sCreate = await request(app)
      .post('/api/admin/subjects')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        subjectName: 'Managerial Economics',
        paperCode: 'BMS-101',
        courseId: createdCourseId,
        semester: 'Semester I'
      });
    assert.equal(sCreate.status, 201);
    const createdSubjectId = sCreate.body.subject._id;

    const sDel = await request(app)
      .delete(`/api/admin/subjects/${createdSubjectId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(sDel.status, 200);

    const cDel = await request(app)
      .delete(`/api/admin/courses/${createdCourseId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(cDel.status, 200);

    // Session CRUD
    const sessCreate = await request(app)
      .post('/api/admin/sessions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        sessionName: 'May-June 2027',
        academicYear: '2026-2027',
        semester: 'Semester II',
        examinationType: 'Theory',
        status: 'published'
      });
    assert.equal(sessCreate.status, 201);
    const sessDel = await request(app)
      .delete(`/api/admin/sessions/${sessCreate.body.session._id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(sessDel.status, 200);

    // Unpublish & Delete datesheet
    const unpub = await request(app)
      .post(`/api/admin/datesheets/${createdDatesheetId}/publish`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'draft' });
    assert.equal(unpub.status, 200);
    assert.equal(unpub.body.datesheet.status, 'draft');

    const delDs = await request(app)
      .delete(`/api/admin/datesheets/${createdDatesheetId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(delDs.status, 200);
  });
});
