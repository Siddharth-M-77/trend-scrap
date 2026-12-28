import mongoose from 'mongoose';
import { USAGE_LOG_TTL_DAYS } from '../config.js';

const ApiUsageLogSchema = new mongoose.Schema(
  {
    clientId: {
      type: String,
      default: null,
      index: true,
    },
    clientName: {
      type: String,
      default: null,
    },
    keyPrefix: {
      type: String,
      default: null,
    },
    endpoint: {
      type: String,
      required: true,
    },
    method: {
      type: String,
      default: 'GET',
    },
    game: {
      type: String,
      default: null,
    },
    ip: {
      type: String,
      default: null,
    },
    origin: {
      type: String,
      default: null,
    },
    statusCode: {
      type: Number,
      required: true,
      index: true,
    },
    latencyMs: {
      type: Number,
      default: 0,
    },
    errorReason: {
      type: String,
      default: null,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    versionKey: false,
    collection: 'api_usage_logs',
  }
);

ApiUsageLogSchema.index({ createdAt: -1 });
ApiUsageLogSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: Math.max(1, USAGE_LOG_TTL_DAYS) * 24 * 60 * 60 }
);

const ApiUsageLog = mongoose.models.ApiUsageLog || mongoose.model('ApiUsageLog', ApiUsageLogSchema);
export default ApiUsageLog;
