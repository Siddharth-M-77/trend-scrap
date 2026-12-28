import mongoose from 'mongoose';

const ApiClientSchema = new mongoose.Schema(
  {
    clientName: {
      type: String,
      required: true,
      trim: true,
    },
    apiKeyHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    keyPrefix: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: ['active', 'suspended'],
      default: 'active',
      index: true,
    },
    verifyMode: {
      type: String,
      enum: ['ip_only', 'domain_only', 'both', 'either'],
      default: 'ip_only',
    },
    allowedIps: {
      type: [String],
      default: [],
    },
    allowedDomains: {
      type: [String],
      default: [],
    },
    allowedGames: {
      type: [String],
      default: ['WinGo_30S', 'WinGo_1M', 'WinGo_3M', 'WinGo_5M'],
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    rateLimitPerMin: {
      type: Number,
      default: 60,
      min: 1,
      max: 10000,
    },
    usageCount: {
      type: Number,
      default: 0,
    },
    lastUsedAt: {
      type: Date,
      default: null,
    },
    lastIp: {
      type: String,
      default: null,
    },
    lastOrigin: {
      type: String,
      default: null,
    },
    notes: {
      type: String,
      default: '',
    },
  },
  {
    timestamps: true,
    collection: 'api_clients',
  }
);

const ApiClient = mongoose.models.ApiClient || mongoose.model('ApiClient', ApiClientSchema);
export default ApiClient;
