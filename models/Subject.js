const mongoose = require('mongoose');

const subjectSchema = new mongoose.Schema(
  {
    subjectName: {
      type: String,
      required: true,
      trim: true
    },
    paperCode: {
      type: String,
      required: true,
      uppercase: true,
      trim: true
    },
    courseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Course',
      required: true
    },
    semester: {
      type: String,
      required: true,
      trim: true
    },
    examinationType: {
      type: String,
      default: 'Theory',
      trim: true
    },
    status: {
      type: String,
      enum: ['active', 'inactive'],
      default: 'active'
    }
  },
  { timestamps: true }
);

subjectSchema.index(
  { paperCode: 1, courseId: 1, semester: 1, examinationType: 1 },
  { unique: true }
);
subjectSchema.index({ paperCode: 1 });
subjectSchema.index({ subjectName: 'text', paperCode: 'text' });

module.exports = mongoose.model('Subject', subjectSchema);
