const express = require('express');
const rateLimit = require('express-rate-limit');
const { listPublicCourses } = require('../controllers/courseController');
const { listPublicSessions } = require('../controllers/sessionController');
const {
  listPublicDatesheets,
  getPublicDatesheetById,
  downloadDatesheetPdf
} = require('../controllers/datesheetController');
const { searchExaminations } = require('../controllers/examinationController');
const {
  uploadAdmitCard,
  extractAdmitCard,
  matchAdmitCard
} = require('../controllers/admitCardController');
const { getHealth, getReadiness } = require('../controllers/healthController');
const { generateTimetablePdf } = require('../controllers/timetableController');
const { admitCardUpload } = require('../middleware/upload');

const router = express.Router();

const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests, please try again shortly.' }
});

router.get('/health', getHealth);
router.get('/health/ready', getReadiness);

router.get('/courses', listPublicCourses);
router.get('/sessions', listPublicSessions);

router.get('/datesheets', listPublicDatesheets);
router.get('/datesheets/:id', getPublicDatesheetById);
router.get('/datesheets/:id/pdf', downloadDatesheetPdf);

router.get('/examinations/search', searchExaminations);

router.post('/admit-card/upload', uploadLimiter, admitCardUpload.single('file'), uploadAdmitCard);
router.post('/admit-card/extract', uploadLimiter, admitCardUpload.single('file'), extractAdmitCard);
router.post('/admit-card/match', matchAdmitCard);

router.post('/timetable/generate', generateTimetablePdf);

module.exports = router;
