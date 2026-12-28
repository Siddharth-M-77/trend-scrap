import mongoose from 'mongoose';
import Redis from 'ioredis';
import {
  ALL_INTERVALS,
  MONGO_URI,
  REDIS_CACHE_HISTORY_LIMIT,
  REDIS_URL,
} from '../config.js';
import DrawResult from '../models/DrawResult.js';
import ApiClient from '../models/ApiClient.js';
import ApiUsageLog from '../models/ApiUsageLog.js';

function mapClientDoc(doc, includeHash = false) {
  if (!doc) return null;
  const obj = doc.toObject ? doc.toObject() : { ...doc };
  const result = {
    id: String(obj._id),
    clientName: obj.clientName,
    keyPrefix: obj.keyPrefix,
    status: obj.status,
    verifyMode: obj.verifyMode,
    allowedIps: obj.allowedIps || [],
    allowedDomains: obj.allowedDomains || [],
    allowedGames: obj.allowedGames || [],
    expiresAt: obj.expiresAt ? new Date(obj.expiresAt).toISOString() : null,
    rateLimitPerMin: obj.rateLimitPerMin,
    usageCount: obj.usageCount || 0,
    lastUsedAt: obj.lastUsedAt ? new Date(obj.lastUsedAt).toISOString() : null,
    lastIp: obj.lastIp || null,
    lastOrigin: obj.lastOrigin || null,
    notes: obj.notes || '',
    createdAt: obj.createdAt ? new Date(obj.createdAt).toISOString() : null,
    updatedAt: obj.updatedAt ? new Date(obj.updatedAt).toISOString() : null,
  };
  if (includeHash) result.apiKeyHash = obj.apiKeyHash;
  return result;
}

function mapDrawDoc(doc) {
  return {
    issue: doc.issueNumber,
    number: doc.number,
    size: doc.size,
    color: doc.color,
    premium: doc.premium ?? null,
    interval: doc.interval,
    gameCode: doc.gameCode,
    source: doc.source,
    proof: doc.proof || null,
    drawEndTime: doc.drawEndTime ? new Date(doc.drawEndTime).getTime() : null,
    scrapedAt: doc.scrapedAt ? new Date(doc.scrapedAt).toISOString() : null,
  };
}

export function createMongoRedisStore() {
  let redis = null;

  const latestKey = (gameCode) => `wingo:latest:${gameCode}`;
  const historyKey = (gameCode) => `wingo:history:${gameCode}`;

  async function init() {
    if (!MONGO_URI) {
      throw new Error('MONGO_URI is required when STORAGE_MODE=mongo');
    }
    await mongoose.connect(MONGO_URI);
    redis = new Redis(REDIS_URL, {
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
    });
    await redis.ping();
    console.log('[store] Connected to MongoDB + Redis');
  }

  async function saveDrawResults(interval, records, meta = {}) {
    const ops = records.map((r) => {
      const issueNumber = String(r.issue || r.issueNumber);
      return {
        updateOne: {
          filter: { gameCode: interval.gameCode, issueNumber },
          update: {
            $set: {
              interval: interval.key,
              number: Number(r.number),
              size: r.size,
              color: r.color,
              premium: r.premium ?? null,
              source: r.source || meta.lastSource || 'rng',
              proof: r.proof || undefined,
              drawEndTime: r.drawEndTime ? new Date(r.drawEndTime) : null,
              scrapedAt: r.scrapedAt ? new Date(r.scrapedAt) : new Date(),
            },
          },
          upsert: true,
        },
      };
    });

    const bulkRes = ops.length > 0 ? await DrawResult.bulkWrite(ops, { ordered: false }) : null;
    const addedCount = bulkRes?.upsertedCount || 0;

    const latestDocs = await DrawResult.find({ gameCode: interval.gameCode })
      .sort({ issueNumber: -1 })
      .limit(Math.max(10, REDIS_CACHE_HISTORY_LIMIT))
      .lean();
    const mapped = latestDocs.map(mapDrawDoc);
    const totalCount = await DrawResult.countDocuments({ gameCode: interval.gameCode });
    const updatedAt = new Date().toISOString();

    const latestPayload = {
      interval: interval.key,
      label: interval.label,
      gameCode: interval.gameCode,
      seconds: interval.seconds,
      updatedAt,
      count: totalCount,
      latest: mapped[0] || null,
      current: meta.current || null,
      source: meta.lastSource || 'rng',
    };

    if (redis) {
      await redis
        .multi()
        .set(latestKey(interval.gameCode), JSON.stringify(latestPayload))
        .set(historyKey(interval.gameCode), JSON.stringify(mapped))
        .exec();
    }

    return {
      interval: interval.key,
      addedCount,
      totalCount,
      latest: mapped[0] || null,
      updatedAt,
    };
  }

  async function getLatestDraw(interval) {
    if (redis) {
      const cached = await redis.get(latestKey(interval.gameCode));
      if (cached) return JSON.parse(cached);
    }
    const latestDoc = await DrawResult.findOne({ gameCode: interval.gameCode })
      .sort({ issueNumber: -1 })
      .lean();
    const count = await DrawResult.countDocuments({ gameCode: interval.gameCode });
    return {
      interval: interval.key,
      label: interval.label,
      gameCode: interval.gameCode,
      seconds: interval.seconds,
      updatedAt: latestDoc?.scrapedAt ? new Date(latestDoc.scrapedAt).toISOString() : null,
      count,
      latest: latestDoc ? mapDrawDoc(latestDoc) : null,
      current: null,
      source: latestDoc?.source || null,
    };
  }

  async function getDrawHistory(interval, limit = 20) {
    const cap = Math.min(Math.max(Number(limit) || 20, 1), 500);
    if (redis && cap <= REDIS_CACHE_HISTORY_LIMIT) {
      const cached = await redis.get(historyKey(interval.gameCode));
      if (cached) {
        return JSON.parse(cached).slice(0, cap);
      }
    }
    const docs = await DrawResult.find({ gameCode: interval.gameCode })
      .sort({ issueNumber: -1 })
      .limit(cap)
      .lean();
    return docs.map(mapDrawDoc);
  }

  async function getAllIntervalsSnapshot(limit = 10) {
    const intervals = {};
    for (const item of ALL_INTERVALS) {
      const latest = await getLatestDraw(item);
      const results = await getDrawHistory(item, limit);
      intervals[item.key] = { ...latest, results };
    }
    return {
      serverTime: Date.now(),
      updatedAt: new Date().toISOString(),
      intervals,
    };
  }

  async function createClient(doc) {
    const created = await ApiClient.create({
      clientName: doc.clientName,
      apiKeyHash: doc.apiKeyHash,
      keyPrefix: doc.keyPrefix,
      status: doc.status || 'active',
      verifyMode: doc.verifyMode || 'ip_only',
      allowedIps: doc.allowedIps || [],
      allowedDomains: doc.allowedDomains || [],
      allowedGames: doc.allowedGames || ALL_INTERVALS.map((i) => i.gameCode),
      expiresAt: new Date(doc.expiresAt),
      rateLimitPerMin: Number(doc.rateLimitPerMin) || 60,
      notes: doc.notes || '',
    });
    return mapClientDoc(created);
  }

  async function listClients() {
    const docs = await ApiClient.find().sort({ createdAt: -1 }).lean();
    return docs.map((d) => mapClientDoc(d));
  }

  async function findClientById(id) {
    if (!mongoose.isValidObjectId(id)) return null;
    const doc = await ApiClient.findById(id).lean();
    return mapClientDoc(doc);
  }

  async function findClientByKeyHash(apiKeyHash) {
    const doc = await ApiClient.findOne({ apiKeyHash }).lean();
    return mapClientDoc(doc, true);
  }

  async function updateClient(id, patch) {
    if (!mongoose.isValidObjectId(id)) return null;
    const doc = await ApiClient.findByIdAndUpdate(
      id,
      { $set: patch },
      { new: true, runValidators: true }
    ).lean();
    return mapClientDoc(doc);
  }

  async function deleteClient(id) {
    if (!mongoose.isValidObjectId(id)) return false;
    const res = await ApiClient.findByIdAndDelete(id);
    return Boolean(res);
  }

  async function recordClientHit(id, { ip, origin }) {
    if (!mongoose.isValidObjectId(id)) return;
    ApiClient.findByIdAndUpdate(id, {
      $inc: { usageCount: 1 },
      $set: { lastUsedAt: new Date(), lastIp: ip || null, lastOrigin: origin || null },
    }).catch(() => {});
  }

  async function checkRateLimit(clientId, limitPerMin) {
    const limit = Math.max(1, Number(limitPerMin) || 60);
    const now = Date.now();
    const bucketId = Math.floor(now / 60_000);
    const key = `wingo:rl:${clientId}:${bucketId}`;
    const resetAt = new Date((bucketId + 1) * 60_000).toISOString();

    const count = await redis.incr(key);
    if (count === 1) {
      await redis.expire(key, 65);
    }

    return {
      allowed: count <= limit,
      count,
      limit,
      remaining: Math.max(0, limit - count),
      resetAt,
    };
  }

  async function addUsageLog(entry) {
    ApiUsageLog.create(entry).catch(() => {});
  }

  async function getUsageLogs({ limit = 100, clientId = '', statusCode = null } = {}) {
    const cap = Math.min(Math.max(Number(limit) || 100, 1), 500);
    const query = {};
    if (clientId) query.clientId = clientId;
    if (statusCode !== null) query.statusCode = Number(statusCode);
    const docs = await ApiUsageLog.find(query).sort({ createdAt: -1 }).limit(cap).lean();
    return docs.map((d) => ({
      id: String(d._id),
      clientId: d.clientId,
      clientName: d.clientName,
      keyPrefix: d.keyPrefix,
      endpoint: d.endpoint,
      method: d.method,
      game: d.game,
      ip: d.ip,
      origin: d.origin,
      statusCode: d.statusCode,
      latencyMs: d.latencyMs,
      errorReason: d.errorReason,
      createdAt: d.createdAt ? new Date(d.createdAt).toISOString() : null,
    }));
  }

  async function getOverviewStats() {
    const now = new Date();
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [totalClients, activeClients, expiredClients, suspendedClients, requests24h, errors24h] =
      await Promise.all([
        ApiClient.countDocuments(),
        ApiClient.countDocuments({ status: 'active', expiresAt: { $gt: now } }),
        ApiClient.countDocuments({ expiresAt: { $lte: now } }),
        ApiClient.countDocuments({ status: 'suspended' }),
        ApiUsageLog.countDocuments({ createdAt: { $gte: dayAgo } }),
        ApiUsageLog.countDocuments({ createdAt: { $gte: dayAgo }, statusCode: { $gte: 400 } }),
      ]);
    return {
      storageMode: 'mongo',
      totalClients,
      activeClients,
      expiredClients,
      suspendedClients,
      requests24h,
      errors24h,
    };
  }

  async function close() {
    if (redis) await redis.quit().catch(() => {});
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect().catch(() => {});
  }

  return {
    mode: 'mongo',
    init,
    close,
    saveDrawResults,
    getLatestDraw,
    getDrawHistory,
    getAllIntervalsSnapshot,
    createClient,
    listClients,
    findClientById,
    findClientByKeyHash,
    updateClient,
    deleteClient,
    recordClientHit,
    checkRateLimit,
    addUsageLog,
    getUsageLogs,
    getOverviewStats,
  };
}
