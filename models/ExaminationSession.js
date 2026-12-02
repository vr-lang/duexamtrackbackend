const mongoose = require('mongoose');

const examinationSessionSchema = new mongoose.Schema(
  {
    sessionName: {
      type: String,
      required: true,
      trim: true
    },
    academicYear: {
      type: String,
      required: true,
      trim: true
    },
    semester: {
      type: String,
      required: true,
      trim: true
    },
    examinationType: {
      type: String,
      required: true,
      trim: true
    },
    status: {
      type: String,
      enum: ['draft', 'published', 'archived'],
      default: 'published'
    }
  },
  { timestamps: true }
);

examinationSessionSchema.index({ sessionName: 1, academicYear: 1, semester: 1 });
examinationSessionSchema.index({ status: 1, academicYear: -1, createdAt: -1 });

module.exports = mongoose.model('ExaminationSession', examinationSessionSchema);
