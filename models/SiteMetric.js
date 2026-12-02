const mongoose = require('mongoose');

const siteMetricSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      trim: true
    },
    totalCount: {
      type: Number,
      default: 0,
      min: 0
    },
    lastEventAt: {
      type: Date,
      default: null
    }
  },
  { timestamps: true }
);

module.exports = mongoose.model('SiteMetric', siteMetricSchema);
