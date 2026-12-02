const { matchPapersToDatesheets } = require('../services/paperMatchingService');
const { generateTimetablePdfBuffer } = require('../services/pdfGenerator');

async function generateTimetablePdf(req, res, next) {
  try {
    const {
      courseId,
      semester,
      examinationSession,
      studentCategory,
      papers,
      subjects
    } = req.body || {};

    const inputPapers = Array.isArray(papers) && papers.length > 0 ? papers : subjects;
    if (!Array.isArray(inputPapers) || inputPapers.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Papers are required to generate the timetable PDF.'
      });
    }

    // Re-verify schedule strictly against published MongoDB datesheet records
    const verifiedTimetable = await matchPapersToDatesheets({
      courseId: courseId || null,
      semester: semester || '',
      examinationSession: examinationSession || '',
      studentCategory: studentCategory || '',
      papers: inputPapers
    });

    const pdfBuffer = await generateTimetablePdfBuffer(verifiedTimetable);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="du-personalized-timetable.pdf"');
    res.setHeader('Content-Length', pdfBuffer.length);
    return res.send(pdfBuffer);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  generateTimetablePdf
};
