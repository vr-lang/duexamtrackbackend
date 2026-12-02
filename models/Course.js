const mongoose = require('mongoose');

const courseSchema = new mongoose.Schema(
  {
    courseName: {
      type: String,
      required: true,
      trim: true
    },
    courseCode: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true
    },
    description: {
      type: String,
      default: '',
      trim: true
    },
    categoryGroup: {
      type: String,
      default: 'Undergraduate',
      trim: true
    },
    accentColor: {
      type: String,
      default: '#FFD426',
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

courseSchema.index({ status: 1, courseName: 1 });
courseSchema.index({ status: 1, createdAt: 1 });

module.exports = mongoose.model('Course', courseSchema);
