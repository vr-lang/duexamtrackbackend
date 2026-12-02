const bcrypt = require('bcryptjs');
const path = require('path');
const env = require('../config/env');
const Admin = require('../models/Admin');
const Course = require('../models/Course');
const ExaminationSession = require('../models/ExaminationSession');
const Datesheet = require('../models/Datesheet');
const Examination = require('../models/Examination');
const Subject = require('../models/Subject');
const { writeSampleDatesheetPdf } = require('./pdfGenerator');
const { getDayName, parseFlexibleDate, parseSemesterNumber, formatSemesterLabel } = require('../utils/normalize');

const DEFAULT_COURSES = [
  {
    courseName: 'B.Com Programme',
    courseCode: 'BCOM-PROG',
    description: 'Bachelor of Commerce (Programme) — NEP-UGCF & CBCS Examinations',
    categoryGroup: 'Commerce',
    accentColor: '#FFD426'
  },
  {
    courseName: 'B.Com Honours',
    courseCode: 'BCOM-HONS',
    description: 'Bachelor of Commerce (Honours) — Core, DSE & GE Datesheets',
    categoryGroup: 'Commerce',
    accentColor: '#B88AF5'
  },
  {
    courseName: 'B.A. Programme',
    courseCode: 'BA-PROG',
    description: 'Bachelor of Arts (Programme) — Discipline & Language Papers',
    categoryGroup: 'Arts & Humanities',
    accentColor: '#42B9E9'
  },
  {
    courseName: 'B.A. Honours',
    courseCode: 'BA-HONS',
    description: 'Bachelor of Arts (Honours) — Economics, English, Pol. Sci. & More',
    categoryGroup: 'Arts & Humanities',
    accentColor: '#39D58B'
  },
  {
    courseName: 'B.Sc. Courses',
    courseCode: 'BSC-ALL',
    description: 'Bachelor of Science (Honours & Programme) — Physics, CS, Math & Bio',
    categoryGroup: 'Science',
    accentColor: '#F17AB5'
  },
  {
    courseName: 'Other DU Courses',
    courseCode: 'OTHER-DU',
    description: 'BMS, BBA(FIA), B.Tech, Postgraduate & Professional Programs',
    categoryGroup: 'Specialised',
    accentColor: '#F45145'
  },
  {
    courseName: 'SOL',
    courseCode: 'DU-SOL',
    description: 'School of Open Learning — Official Undergraduate & PG Schedules',
    categoryGroup: 'Open Learning',
    accentColor: '#FFD426'
  },
  {
    courseName: 'NCWEB',
    courseCode: 'DU-NCWEB',
    description: 'Non-Collegiate Women’s Education Board — Weekend Centre Schedules',
    categoryGroup: 'NCWEB',
    accentColor: '#B88AF5'
  }
];

async function ensureAdminAccount() {
  if (!env.adminEmail || !env.adminPassword) {
    return null;
  }
  const existing = await Admin.findOne({ email: env.adminEmail.toLowerCase() });
  if (existing) return existing;

  const passwordHash = await bcrypt.hash(env.adminPassword, 12);
  const admin = await Admin.create({
    email: env.adminEmail.toLowerCase(),
    passwordHash,
    role: 'superadmin'
  });
  return admin;
}

async function ensureDefaultCourses() {
  const count = await Course.countDocuments();
  if (count > 0) return Course.find().lean();

  await Course.insertMany(DEFAULT_COURSES);
  return Course.find().lean();
}

async function seedSampleDatabase() {
  await ensureAdminAccount();
  const courses = await ensureDefaultCourses();
  const courseByCode = new Map(courses.map((c) => [c.courseCode, c]));

  const existingDatesheets = await Datesheet.countDocuments();
  if (existingDatesheets > 0) {
    return { seeded: false, message: 'Database already contains datesheet records.' };
  }

  // Create examination sessions
  await ExaminationSession.insertMany([
    {
      sessionName: 'May-June 2026',
      academicYear: '2025-2026',
      semester: 'Semester IV',
      examinationType: 'Theory',
      status: 'published'
    },
    {
      sessionName: 'May-June 2026',
      academicYear: '2025-2026',
      semester: 'Semester VI',
      examinationType: 'Theory',
      status: 'published'
    },
    {
      sessionName: 'Nov-Dec 2026',
      academicYear: '2026-2027',
      semester: 'Semester I',
      examinationType: 'Theory',
      status: 'published'
    }
  ]);

  const sampleSpecs = [
    {
      courseCode: 'BCOM-HONS',
      title: 'Final Date Sheet — B.Com (Hons.) Semester IV Theory Examinations (May-June 2026)',
      semester: 'Semester IV',
      examinationSession: 'May-June 2026',
      academicYear: '2025-2026',
      examinationType: 'Theory',
      studentCategory: 'Regular',
      publicationDate: '2026-04-12',
      lastUpdated: '2026-04-28',
      revisionNumber: 2,
      isRevised: true,
      fileName: 'du-bcom-hons-sem4-may-june-2026.pdf',
      entries: [
        {
          paperCode: '2412082401',
          subjectName: 'Cost Accounting',
          date: '2026-12-12',
          start: '09:30 AM',
          end: '12:30 PM'
        },
        {
          paperCode: '2412082402',
          subjectName: 'Business Mathematics',
          date: '2026-12-16',
          start: '09:30 AM',
          end: '12:30 PM'
        },
        {
          paperCode: '2412082403',
          subjectName: 'International Business',
          date: '2026-12-20',
          start: '09:30 AM',
          end: '12:30 PM'
        },
        {
          paperCode: '2412082404',
          subjectName: 'Corporate Governance & Auditing',
          date: '2026-12-24',
          start: '09:30 AM',
          end: '12:30 PM'
        }
      ]
    },
    {
      courseCode: 'BA-HONS',
      title: 'Official Date Sheet — B.A. (Hons.) Semester VI Theory Examinations (May-June 2026)',
      semester: 'Semester VI',
      examinationSession: 'May-June 2026',
      academicYear: '2025-2026',
      examinationType: 'Theory',
      studentCategory: 'Regular',
      publicationDate: '2026-04-15',
      lastUpdated: '2026-04-15',
      revisionNumber: 1,
      isRevised: false,
      fileName: 'du-ba-hons-sem6-may-june-2026.pdf',
      entries: [
        {
          paperCode: '12271601',
          subjectName: 'Indian Economy II',
          date: '2026-12-14',
          start: '09:30 AM',
          end: '12:30 PM'
        },
        {
          paperCode: '12271602',
          subjectName: 'Development Economics II',
          date: '2026-12-18',
          start: '09:30 AM',
          end: '12:30 PM'
        },
        {
          paperCode: '12271603',
          subjectName: 'Environmental Economics',
          date: '2026-12-22',
          start: '02:30 PM',
          end: '05:30 PM'
        }
      ]
    },
    {
      courseCode: 'DU-SOL',
      title: 'Revised Date Sheet — SOL B.Com Programme Semester IV (May-June 2026)',
      semester: 'Semester IV',
      examinationSession: 'May-June 2026',
      academicYear: '2025-2026',
      examinationType: 'Theory',
      studentCategory: 'SOL',
      publicationDate: '2026-04-18',
      lastUpdated: '2026-05-02',
      revisionNumber: 2,
      isRevised: true,
      fileName: 'du-sol-bcom-prog-sem4-2026.pdf',
      entries: [
        {
          paperCode: '62414401',
          subjectName: 'Corporate Accounting (SOL)',
          date: '2026-12-15',
          start: '02:30 PM',
          end: '05:30 PM'
        },
        {
          paperCode: '62414402',
          subjectName: 'Cost Accounting (SOL)',
          date: '2026-12-19',
          start: '02:30 PM',
          end: '05:30 PM'
        },
        {
          paperCode: '62414403',
          subjectName: 'E-Commerce & Digital Marketing',
          date: '2026-12-23',
          start: '02:30 PM',
          end: '05:30 PM'
        }
      ]
    },
    {
      courseCode: 'BSC-ALL',
      title: 'Official Date Sheet — B.Sc. (Hons.) Computer Science Semester IV (Nov-Dec 2026)',
      semester: 'Semester IV',
      examinationSession: 'Nov-Dec 2026',
      academicYear: '2026-2027',
      examinationType: 'Theory',
      studentCategory: 'Regular',
      publicationDate: '2026-11-10',
      lastUpdated: '2026-11-22',
      revisionNumber: 2,
      isRevised: true,
      fileName: 'du-bsc-cs-sem4-nov-dec-2026.pdf',
      entries: [
        {
          paperCode: '32341401',
          subjectName: 'Design and Analysis of Algorithms',
          date: '2026-12-11',
          start: '09:30 AM',
          end: '12:30 PM'
        },
        {
          paperCode: '32341402',
          subjectName: 'Software Engineering',
          date: '2026-12-15',
          start: '09:30 AM',
          end: '12:30 PM'
        },
        {
          paperCode: '32341403',
          subjectName: 'Database Management Systems',
          date: '2026-12-19',
          start: '09:30 AM',
          end: '12:30 PM'
        }
      ]
    }
  ];

  for (const spec of sampleSpecs) {
    const course = courseByCode.get(spec.courseCode);
    if (!course) continue;

    const pdfDiskPath = path.join(env.datesheetsUploadDir, spec.fileName);
    const semNum = parseSemesterNumber(spec.semester) || 4;
    const parsedEntries = spec.entries.map((e) => {
      const examDate = parseFlexibleDate(e.date);
      return {
        paperCode: e.paperCode,
        subject: course.courseName.toUpperCase(),
        subjectName: e.subjectName,
        description: e.subjectName,
        semester: semNum,
        semesterLabel: formatSemesterLabel(semNum),
        examinationDate: examDate,
        examinationDay: getDayName(examDate),
        startTime: e.start,
        endTime: e.end,
        examinationStartTime: e.start,
        examinationEndTime: e.end,
        paperType: spec.examinationType,
        examinationType: spec.examinationType
      };
    });

    await writeSampleDatesheetPdf({
      filePath: pdfDiskPath,
      title: spec.title,
      courseName: course.courseName,
      semester: spec.semester,
      session: spec.examinationSession,
      entries: parsedEntries
    });

    const originalPdfUrl = `/uploads/datesheets/${spec.fileName}`;
    const ds = await Datesheet.create({
      title: spec.title,
      university: 'University of Delhi',
      course: course.courseName,
      courseId: course._id,
      semester: spec.semester,
      semestersCovered: [semNum],
      examinationSession: spec.examinationSession,
      academicYear: spec.academicYear,
      examinationType: spec.examinationType,
      studentCategory: spec.studentCategory,
      studentCategories: [spec.studentCategory],
      originalPdfUrl,
      originalPdfName: spec.fileName,
      publicationDate: parseFlexibleDate(spec.publicationDate),
      lastUpdated: parseFlexibleDate(spec.lastUpdated),
      status: 'published',
      extractionStatus: 'verified',
      revisionNumber: spec.revisionNumber,
      isRevised: spec.isRevised,
      revisionHistory: [
        {
          revisionNumber: 1,
          originalPdfUrl,
          originalPdfName: spec.fileName,
          updatedAt: parseFlexibleDate(spec.publicationDate),
          note: 'Initial published version',
          updatedBy: env.adminEmail
        }
      ]
    });

    await Examination.insertMany(
      parsedEntries.map((entry) => ({
        datesheetId: ds._id,
        courseId: course._id,
        course: course.courseName,
        examinationSession: spec.examinationSession,
        studentCategory: spec.studentCategory,
        ...entry
      }))
    );

    for (const entry of parsedEntries) {
      await Subject.updateOne(
        {
          paperCode: entry.paperCode,
          courseId: course._id,
          semester: spec.semester,
          examinationType: spec.examinationType
        },
        {
          $setOnInsert: {
            subjectName: entry.subjectName,
            paperCode: entry.paperCode,
            courseId: course._id,
            semester: spec.semester,
            examinationType: spec.examinationType,
            status: 'active'
          }
        },
        { upsert: true }
      );
    }
  }

  return { seeded: true, message: 'Sample DU datesheets, courses, sessions, and subjects seeded.' };
}

module.exports = {
  ensureAdminAccount,
  ensureDefaultCourses,
  seedSampleDatabase,
  DEFAULT_COURSES
};
