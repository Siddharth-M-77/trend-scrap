import mongoose from 'mongoose';

const DrawResultSchema = new mongoose.Schema(
  {
    gameCode: {
      type: String,
      required: true,
      index: true,
    },
    interval: {
      type: String,
      required: true,
    },
    issueNumber: {
      type: String,
      required: true,
    },
    number: {
      type: Number,
      required: true,
      min: 0,
      max: 9,
    },
    size: {
      type: String,
      enum: ['big', 'small'],
      required: true,
    },
    color: {
      type: String,
      required: true,
    },
    premium: {
      type: String,
      default: null,
    },
    source: {
      type: String,
      default: 'rng',
    },
    proof: {
      serverSeedHash: { type: String, default: null },
      clientSeed: { type: String, default: null },
      hash: { type: String, default: null },
    },
    drawEndTime: {
      type: Date,
      default: null,
    },
    scrapedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
    collection: 'draw_results',
  }
);

DrawResultSchema.index({ gameCode: 1, issueNumber: 1 }, { unique: true });
DrawResultSchema.index({ gameCode: 1, issueNumber: -1 });

const DrawResult = mongoose.models.DrawResult || mongoose.model('DrawResult', DrawResultSchema);
export default DrawResult;
