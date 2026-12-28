import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  ALL_INTERVALS,
  DATA_DIR,
  MAX_HISTORY_ROWS,
  MAX_USAGE_LOGS,
} from '../config.js';
import { dedupeAndSort } from '../normalizer.js';
import { getIntervalJsonPath, saveIntervalRecords, updateLatestSummary } from '../storage.js';

const CLIENTS_FILE = path.join(DATA_DIR, 'clients.json');
const LOGS_FILE = path.join(DATA_DIR, 'usage-logs.json');

async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

async function atomicWriteJson(filePath, data) {
  await ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  await fs.rename(tmpPath, filePath);
}

async function readJsonFile(filePath, fallback) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
}

export function createFileStore() {
  const latestCache = new Map(); // gameCode -> { interval, label, gameCode, seconds, updatedAt, count, latest, current, source, results }
  const rateBuckets = new Map(); // `${clientId}:${minuteBucket}` -> { count, expiresAt }
  let clients = [];
  let logs = [];
  let writeQueue = Promise.resolve();

  function enqueue(fn) {
    writeQueue = writeQueue.then(fn).catch((err) => {
      console.error('[fileStore] Persist error:', err.message);
    });
    return writeQueue;
  }

  function pruneRateBuckets() {
    const now = Date.now();
    for (const [key, bucket] of rateBuckets.entries()) {
      if (bucket.expiresAt <= now) rateBuckets.delete(key);
    }
  }

  async function init() {
    await ensureDir(DATA_DIR);
    clients = await readJsonFile(CLIENTS_FILE, []);
    if (!Array.isArray(clients)) clients = [];
    logs = await readJsonFile(LOGS_FILE, []);
    if (!Array.isArray(logs)) logs = [];

    // Warm cache from any existing wingo-*.json files
    for (const interval of ALL_INTERVALS) {
      const data = await readJsonFile(getIntervalJsonPath(interval.key), null);
      if (data && Array.isArray(data.results)) {
        latestCache.set(interval.gameCode, {
          interval: interval.key,
          label: interval.label,
          gameCode: interval.gameCode,
          seconds: interval.seconds,
          updatedAt: data.updatedAt || null,
          count: data.count || data.results.length,
          latest: data.latest || data.results[0] || null,
          current: data.meta?.current || null,
          source: data.meta?.lastSource || 'file',
          results: data.results.slice(0, 100),
        });
      }
    }
  }

  async function saveDrawResults(interval, records, meta = {}) {
    const normalized = records.map((r) => ({
      issue: String(r.issue || r.issueNumber),
      number: Number(r.number),
      size: r.size,
      color: r.color,
      premium: r.premium ?? null,
      interval: interval.key,
      gameCode: interval.gameCode,
      source: r.source || meta.lastSource || 'rng',
      proof: r.proof || null,
      drawEndTime: r.drawEndTime || null,
      scrapedAt: r.scrapedAt || new Date().toISOString(),
      raw: r.raw || undefined,
    }));

    const saved = await saveIntervalRecords(interval.key, normalized, {
      label: interval.label,
      gameCode: interval.gameCode,
      seconds: interval.seconds,
      issueCode: interval.issueCode,
      lastSource: meta.lastSource || 'rng',
      serviceTime: meta.serviceTime || Date.now(),
      current: meta.current || null,
      previous: meta.previous || null,
      next: meta.next || null,
    });

    const existing = latestCache.get(interval.gameCode)?.results || [];
    const merged = dedupeAndSort([...normalized, ...existing]).slice(0, Math.max(100, MAX_HISTORY_ROWS));
    latestCache.set(interval.gameCode, {
      interval: interval.key,
      label: interval.label,
      gameCode: interval.gameCode,
      seconds: interval.seconds,
      updatedAt: saved.updatedAt,
      count: saved.totalCount,
      latest: saved.latest,
      current: meta.current || null,
      source: meta.lastSource || 'rng',
      results: merged.slice(0, 100),
    });

    await updateLatestSummary(ALL_INTERVALS.map((i) => i.key));
    return saved;
  }

  async function getLatestDraw(interval) {
    const cached = latestCache.get(interval.gameCode);
    if (cached) {
      return {
        interval: interval.key,
        label: interval.label,
        gameCode: interval.gameCode,
        seconds: interval.seconds,
        updatedAt: cached.updatedAt,
        count: cached.count,
        latest: cached.latest,
        current: cached.current,
        source: cached.source,
      };
    }
    return {
      interval: interval.key,
      label: interval.label,
      gameCode: interval.gameCode,
      seconds: interval.seconds,
      updatedAt: null,
      count: 0,
      latest: null,
      current: null,
      source: null,
    };
  }

  async function getDrawHistory(interval, limit = 20) {
    const cap = Math.min(Math.max(Number(limit) || 20, 1), 500);
    const cached = latestCache.get(interval.gameCode);
    if (cached && cached.results.length >= cap) {
      return cached.results.slice(0, cap);
    }
    const fileData = await readJsonFile(getIntervalJsonPath(interval.key), null);
    if (fileData && Array.isArray(fileData.results)) {
      return fileData.results.slice(0, cap);
    }
    return cached ? cached.results.slice(0, cap) : [];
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

  function sanitizeClient(client, includeHash = false) {
    if (!client) return null;
    const copy = { ...client, id: client.id || client._id };
    if (!includeHash) delete copy.apiKeyHash;
    return copy;
  }

  async function createClient(doc) {
    const now = new Date().toISOString();
    const record = {
      id: crypto.randomUUID(),
      clientName: doc.clientName,
      apiKeyHash: doc.apiKeyHash,
      keyPrefix: doc.keyPrefix,
      status: doc.status || 'active',
      verifyMode: doc.verifyMode || 'ip_only',
      allowedIps: doc.allowedIps || [],
      allowedDomains: doc.allowedDomains || [],
      allowedGames: doc.allowedGames || ALL_INTERVALS.map((i) => i.gameCode),
      expiresAt: new Date(doc.expiresAt).toISOString(),
      rateLimitPerMin: Number(doc.rateLimitPerMin) || 60,
      usageCount: 0,
      lastUsedAt: null,
      lastIp: null,
      lastOrigin: null,
      notes: doc.notes || '',
      createdAt: now,
      updatedAt: now,
    };
    clients.unshift(record);
    await enqueue(() => atomicWriteJson(CLIENTS_FILE, clients));
    return sanitizeClient(record);
  }

  async function listClients() {
    return clients.map((c) => sanitizeClient(c));
  }

  async function findClientById(id) {
    const found = clients.find((c) => c.id === id);
    return found ? sanitizeClient(found) : null;
  }

  async function findClientByKeyHash(apiKeyHash) {
    const found = clients.find((c) => c.apiKeyHash === apiKeyHash);
    return found ? sanitizeClient(found, true) : null;
  }

  async function updateClient(id, patch) {
    const idx = clients.findIndex((c) => c.id === id);
    if (idx === -1) return null;
    const current = clients[idx];
    const updated = {
      ...current,
      ...patch,
      id: current.id,
      updatedAt: new Date().toISOString(),
    };
    if (patch.expiresAt) updated.expiresAt = new Date(patch.expiresAt).toISOString();
    clients[idx] = updated;
    await enqueue(() => atomicWriteJson(CLIENTS_FILE, clients));
    return sanitizeClient(updated);
  }

  async function deleteClient(id) {
    const before = clients.length;
    clients = clients.filter((c) => c.id !== id);
    if (clients.length === before) return false;
    await enqueue(() => atomicWriteJson(CLIENTS_FILE, clients));
    return true;
  }

  async function recordClientHit(id, { ip, origin }) {
    const idx = clients.findIndex((c) => c.id === id);
    if (idx === -1) return;
    clients[idx].usageCount = (clients[idx].usageCount || 0) + 1;
    clients[idx].lastUsedAt = new Date().toISOString();
    clients[idx].lastIp = ip || null;
    clients[idx].lastOrigin = origin || null;
    enqueue(() => atomicWriteJson(CLIENTS_FILE, clients));
  }

  async function checkRateLimit(clientId, limitPerMin) {
    pruneRateBuckets();
    const limit = Math.max(1, Number(limitPerMin) || 60);
    const now = Date.now();
    const windowMs = 60_000;
    const bucketId = Math.floor(now / windowMs);
    const key = `${clientId}:${bucketId}`;
    const resetAtMs = (bucketId + 1) * windowMs;

    let bucket = rateBuckets.get(key);
    if (!bucket) {
      bucket = { count: 0, expiresAt: resetAtMs + 5000 };
      rateBuckets.set(key, bucket);
    }
    bucket.count += 1;

    return {
      allowed: bucket.count <= limit,
      count: bucket.count,
      limit,
      remaining: Math.max(0, limit - bucket.count),
      resetAt: new Date(resetAtMs).toISOString(),
    };
  }

  async function addUsageLog(entry) {
    const record = {
      id: crypto.randomUUID(),
      ...entry,
      createdAt: new Date().toISOString(),
    };
    logs.unshift(record);
    if (logs.length > MAX_USAGE_LOGS) {
      logs = logs.slice(0, MAX_USAGE_LOGS);
    }
    enqueue(() => atomicWriteJson(LOGS_FILE, logs));
    return record;
  }

  async function getUsageLogs({ limit = 100, clientId = '', statusCode = null } = {}) {
    const cap = Math.min(Math.max(Number(limit) || 100, 1), 500);
    return logs
      .filter((l) => {
        if (clientId && l.clientId !== clientId) return false;
        if (statusCode !== null && Number(l.statusCode) !== Number(statusCode)) return false;
        return true;
      })
      .slice(0, cap);
  }

  async function getOverviewStats() {
    const now = Date.now();
    const dayAgo = now - 24 * 60 * 60 * 1000;
    const last24h = logs.filter((l) => new Date(l.createdAt).getTime() >= dayAgo);
    const error24h = last24h.filter((l) => Number(l.statusCode) >= 400);
    return {
      storageMode: 'file',
      totalClients: clients.length,
      activeClients: clients.filter((c) => c.status === 'active' && new Date(c.expiresAt).getTime() > now).length,
      expiredClients: clients.filter((c) => new Date(c.expiresAt).getTime() <= now).length,
      suspendedClients: clients.filter((c) => c.status === 'suspended').length,
      requests24h: last24h.length,
      errors24h: error24h.length,
    };
  }

  async function close() {
    await writeQueue;
  }

  return {
    mode: 'file',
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
