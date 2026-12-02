const mongoose = require('mongoose');

const examinationSchema = new mongoose.Schema(
  {
    datesheetId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Datesheet',
      required: true
    },
    courseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Course',
      required: true
    },
    course: {
      type: String,
      default: '',
      trim: true
    },
    examinationSession: {
      type: String,
      required: true,
      trim: true
    },
    studentCategory: {
      type: String,
      enum: ['Regular', 'SOL', 'NCWEB'],
      default: 'Regular'
    },
    examinationDate: {
      type: Date,
      required: true
    },
    examinationDay: {
      type: String,
      required: true,
      trim: true
    },
    startTime: {
      type: String,
      required: true,
      trim: true
    },
    endTime: {
      type: String,
      required: true,
      trim: true
    },
    // Backwards-compatible aliases kept in sync for matching/search/PDF export
    examinationStartTime: {
      type: String,
      required: true,
      trim: true
    },
    examinationEndTime: {
      type: String,
      required: true,
      trim: true
    },
    session: {
      type: String,
      default: '',
      trim: true
    },
    paperType: {
      type: String,
      default: 'Theory',
      trim: true
    },
    examinationType: {
      type: String,
      required: true,
      trim: true
    },
    subject: {
      type: String,
      default: '',
      trim: true
    },
    subjectName: {
      type: String,
      required: true,
      trim: true
    },
    semester: {
      type: Number,
      min: 1,
      max: 10
    },
    semesterLabel: {
      type: String,
      default: '',
      trim: true
    },
    paperCode: {
      type: String,
      required: true,
      uppercase: true,
      trim: true
    },
    description: {
      type: String,
      default: '',
      trim: true
    },
    sourcePage: {
      type: Number,
      default: 1
    },
    verificationStatus: {
      type: String,
      enum: ['green', 'yellow', 'red'],
      default: 'green'
    },
    validationNotes: {
      type: [String],
      default: []
    },
    rawPdfText: {
      type: String,
      default: ''
    },
    ocrExtractedText: {
      type: String,
      default: ''
    },
    ocrConfidence: {
      type: Number,
      default: null
    }
  },
  { timestamps: true }
);

examinationSchema.index({ paperCode: 1 });
examinationSchema.index({ datesheetId: 1, paperCode: 1 });
examinationSchema.index({ datesheetId: 1, examinationDate: 1, startTime: 1, paperCode: 1 });
examinationSchema.index({ course: 1, semester: 1 });
examinationSchema.index({ courseId: 1, semester: 1, examinationSession: 1 });
examinationSchema.index({ examinationDate: 1 });
examinationSchema.index({ datesheetId: 1 });
examinationSchema.index({ subjectName: 'text', description: 'text', subject: 'text', paperCode: 'text' });

module.exports = mongoose.model('Examination', examinationSchema);
