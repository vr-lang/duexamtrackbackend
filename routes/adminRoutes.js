const express = require('express');
const rateLimit = require('express-rate-limit');
const { requireAdminAuth } = require('../middleware/auth');
const { datesheetPdfUpload } = require('../middleware/upload');
const { loginAdmin, getAdminProfile } = require('../controllers/adminAuthController');
const { getDashboard } = require('../controllers/adminController');
const {
  extractDatesheetPdfPreview,
  createDatesheet,
  listAdminDatesheets,
  getAdminDatesheetById,
  updateDatesheet,
  publishDatesheet,
  deleteDatesheet,
  downloadDatesheetPdf
} = require('../controllers/datesheetController');
const {
  listAdminCourses,
  createCourse,
  updateCourse,
  deleteCourse
} = require('../controllers/courseController');
const {
  listAdminSubjects,
  createSubject,
  updateSubject,
  deleteSubject
} = require('../controllers/subjectController');
const {
  listAdminSessions,
  createSession,
  updateSession,
  deleteSession
} = require('../controllers/sessionController');

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many login attempts. Please try again later.' }
});

// Public admin login endpoint
router.post('/login', loginLimiter, loginAdmin);

// All routes below require valid Admin JWT
router.use(requireAdminAuth);

router.get('/me', getAdminProfile);
router.get('/dashboard', getDashboard);

// Datesheets management
router.post('/datesheets/extract', datesheetPdfUpload.single('pdf'), extractDatesheetPdfPreview);
router.post('/datesheets', datesheetPdfUpload.single('pdf'), createDatesheet);
router.get('/datesheets', listAdminDatesheets);
router.get('/datesheets/:id', getAdminDatesheetById);
router.get('/datesheets/:id/pdf', downloadDatesheetPdf);
router.put('/datesheets/:id', datesheetPdfUpload.single('pdf'), updateDatesheet);
router.delete('/datesheets/:id', deleteDatesheet);
router.post('/datesheets/:id/publish', publishDatesheet);

// Courses management
router.get('/courses', listAdminCourses);
router.post('/courses', createCourse);
router.put('/courses/:id', updateCourse);
router.delete('/courses/:id', deleteCourse);

// Subjects management
router.get('/subjects', listAdminSubjects);
router.post('/subjects', createSubject);
router.put('/subjects/:id', updateSubject);
router.delete('/subjects/:id', deleteSubject);

// Examination sessions management
router.get('/sessions', listAdminSessions);
router.post('/sessions', createSession);
router.put('/sessions/:id', updateSession);
router.delete('/sessions/:id', deleteSession);

module.exports = router;
