const mongoose = require('mongoose');

const revisionHistorySchema = new mongoose.Schema(
  {
    revisionNumber: { type: Number, required: true },
    originalPdfUrl: { type: String, required: true },
    originalPdfName: { type: String, default: '' },
    updatedAt: { type: Date, default: Date.now },
    note: { type: String, default: '' },
    updatedBy: { type: String, default: '' }
  },
  { _id: false }
);

const datesheetSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true
    },
    university: {
      type: String,
      default: 'University of Delhi',
      trim: true
    },
    course: {
      type: String,
      default: '',
      trim: true
    },
    courseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Course',
      required: true
    },
    scheme: {
      type: String,
      default: '',
      trim: true
    },
    semester: {
      type: String,
      required: true,
      trim: true
    },
    semestersCovered: {
      type: [Number],
      default: []
    },
    examinationSession: {
      type: String,
      required: true,
      trim: true
    },
    academicYear: {
      type: String,
      required: true,
      trim: true
    },
    examinationType: {
      type: String,
      required: true,
      trim: true
    },
    studentCategory: {
      type: String,
      enum: ['Regular', 'SOL', 'NCWEB'],
      required: true
    },
    studentCategories: {
      type: [String],
      default: []
    },
    documentType: {
      type: String,
      default: 'Official Examination Datesheet',
      trim: true
    },
    documentNotes: {
      type: [String],
      default: []
    },
    originalPdfUrl: {
      type: String,
      required: true
    },
    originalPdfName: {
      type: String,
      default: ''
    },
    publicationDate: {
      type: Date,
      required: true
    },
    lastUpdated: {
      type: Date,
      default: Date.now
    },
    status: {
      type: String,
      enum: ['draft', 'published', 'archived'],
      default: 'draft'
    },
    revisionNumber: {
      type: Number,
      default: 1,
      min: 1
    },
    isRevised: {
      type: Boolean,
      default: false
    },
    extractionStatus: {
      type: String,
      enum: ['pending', 'extracted', 'verified', 'failed', 'manual'],
      default: 'extracted'
    },
    extractionSummary: {
      strategy: { type: String, default: '' },
      totalPages: { type: Number, default: 0 },
      groupsFound: { type: Number, default: 0 },
      rowsExtracted: { type: Number, default: 0 },
      greenCount: { type: Number, default: 0 },
      yellowCount: { type: Number, default: 0 },
      redCount: { type: Number, default: 0 },
      warnings: { type: [String], default: [] }
    },
    revisionHistory: {
      type: [revisionHistorySchema],
      default: []
    }
  },
  { timestamps: true }
);

datesheetSchema.index({ status: 1, courseId: 1, semester: 1, examinationSession: 1 });
datesheetSchema.index({ status: 1, lastUpdated: -1, publicationDate: -1 });
datesheetSchema.index({ status: 1, isRevised: -1, lastUpdated: -1 });
datesheetSchema.index({ status: 1, courseId: 1, lastUpdated: -1 });
datesheetSchema.index({ studentCategory: 1, academicYear: 1, examinationType: 1 });
datesheetSchema.index({ course: 1, semestersCovered: 1 });
datesheetSchema.index({ title: 'text', examinationSession: 'text', course: 'text' });

module.exports = mongoose.model('Datesheet', datesheetSchema);
