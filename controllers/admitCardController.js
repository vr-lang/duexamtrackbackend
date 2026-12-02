const fs = require('fs/promises');
const path = require('path');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const Course = require('../models/Course');
const SiteMetric = require('../models/SiteMetric');
const { extractAdmitCardInfo } = require('../services/admitCardExtractor');
const { matchPapersToDatesheets } = require('../services/paperMatchingService');

async function incrementMetric(key) {
  try {
    await SiteMetric.findOneAndUpdate(
      { key },
      {
        $inc: { totalCount: 1 },
        $set: { lastEventAt: new Date() }
      },
      { upsert: true }
    );
  } catch (err) {
    console.warn('[Metric Warning]', err.message);
  }
}

async function cleanupStaleTempFiles() {
  try {
    const files = await fs.readdir(env.tmpUploadDir);
    const cutoff = Date.now() - 10 * 60 * 1000;
    await Promise.all(
      files.map(async (f) => {
        if (f === '.gitkeep') return;
        const full = path.join(env.tmpUploadDir, f);
        try {
          const stat = await fs.stat(full);
          if (stat.mtimeMs < cutoff) {
            await fs.unlink(full);
          }
        } catch (_e) {
          // ignore
        }
      })
    );
  } catch (_e) {
    // ignore
  }
}

async function safeUnlink(filePath) {
  if (!filePath) return;
  try {
    await fs.unlink(filePath);
  } catch (_e) {
    // already deleted
  }
}

async function uploadAdmitCard(req, res, next) {
  try {
    cleanupStaleTempFiles();
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'Please select a valid PDF, JPG, JPEG, or PNG admit card file.'
      });
    }

    const fileToken = jwt.sign(
      {
        filename: req.file.filename,
        mimeType: req.file.mimetype,
        size: req.file.size
      },
      env.jwtSecret,
      { expiresIn: '15m' }
    );

    return res.json({
      success: true,
      fileToken,
      fileInfo: {
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
        size: req.file.size
      }
    });
  } catch (err) {
    return next(err);
  }
}

async function extractAdmitCard(req, res, next) {
  let tempFilePath = null;
  let mimeType = null;

  try {
    if (req.file) {
      tempFilePath = req.file.path;
      mimeType = req.file.mimetype;
    } else if (req.body?.fileToken) {
      let payload;
      try {
        payload = jwt.verify(req.body.fileToken, env.jwtSecret);
      } catch (_e) {
        return res.status(400).json({
          success: false,
          message: 'Upload session expired. Please upload your admit card again.'
        });
      }
      const safeName = path.basename(payload.filename || '');
      tempFilePath = path.join(env.tmpUploadDir, safeName);
      mimeType = payload.mimeType;
    } else {
      return res.status(400).json({
        success: false,
        message: 'No admit card file or upload token provided.'
      });
    }

    const activeCourses = await Course.find({ status: 'active' }).lean();
    const extracted = await extractAdmitCardInfo({
      filePath: tempFilePath,
      mimeType,
      activeCourses
    });

    await safeUnlink(tempFilePath);
    tempFilePath = null;

    await incrementMetric('admit_cards_tested');

    return res.json({
      success: true,
      extracted
    });
  } catch (err) {
    return next(err);
  } finally {
    // Always delete student admit card immediately after processing for privacy
    await safeUnlink(tempFilePath);
  }
}

async function matchAdmitCard(req, res, next) {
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
        message: 'At least one paper with a paper code is required to generate your timetable.'
      });
    }

    const result = await matchPapersToDatesheets({
      courseId: courseId || null,
      semester: semester || '',
      examinationSession: examinationSession || '',
      studentCategory: studentCategory || '',
      papers: inputPapers
    });

    await incrementMetric('timetables_matched');

    return res.json({
      success: true,
      timetable: result
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  uploadAdmitCard,
  extractAdmitCard,
  matchAdmitCard
};
