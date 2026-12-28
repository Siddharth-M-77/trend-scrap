import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR, MAX_HISTORY_ROWS, WRITE_CSV } from './config.js';
import { dedupeAndSort } from './normalizer.js';

async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

async function atomicWrite(filePath, content) {
  await ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmpPath, content, 'utf8');
  await fs.rename(tmpPath, filePath);
}

function escapeCsvCell(value) {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

function recordsToCsv(records) {
  const headers = ['issue', 'number', 'size', 'color', 'premium', 'interval', 'source', 'scrapedAt'];
  const lines = [headers.join(',')];
  for (const r of records) {
    lines.push(headers.map((h) => escapeCsvCell(r[h])).join(','));
  }
  return `${lines.join('\n')}\n`;
}

export function getIntervalJsonPath(intervalKey) {
  return path.join(DATA_DIR, `wingo-${intervalKey}.json`);
}

export function getIntervalCsvPath(intervalKey) {
  return path.join(DATA_DIR, `wingo-${intervalKey}.csv`);
}

export function getLatestJsonPath() {
  return path.join(DATA_DIR, 'latest.json');
}

export async function readIntervalRecords(intervalKey) {
  const filePath = getIntervalJsonPath(intervalKey);
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed.results) ? parsed.results : [];
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

export async function saveIntervalRecords(intervalKey, newRecords, meta = {}) {
  const existing = await readIntervalRecords(intervalKey);
  const existingIssues = new Set(existing.map((r) => r.issue));
  const merged = dedupeAndSort([...newRecords, ...existing]).slice(0, MAX_HISTORY_ROWS);
  const addedCount = newRecords.filter((r) => r?.issue && !existingIssues.has(r.issue)).length;

  const updatedAt = new Date().toISOString();
  const payload = {
    interval: intervalKey,
    updatedAt,
    count: merged.length,
    latest: merged[0] || null,
    meta,
    results: merged,
  };

  await atomicWrite(getIntervalJsonPath(intervalKey), `${JSON.stringify(payload, null, 2)}\n`);

  if (WRITE_CSV) {
    await atomicWrite(getIntervalCsvPath(intervalKey), recordsToCsv(merged));
  }

  return {
    interval: intervalKey,
    addedCount,
    totalCount: merged.length,
    latest: merged[0] || null,
    updatedAt,
  };
}

export async function updateLatestSummary(intervalKeys) {
  const summary = {
    updatedAt: new Date().toISOString(),
    intervals: {},
  };

  for (const key of intervalKeys) {
    const filePath = getIntervalJsonPath(key);
    try {
      const parsed = JSON.parse(await fs.readFile(filePath, 'utf8'));
      summary.intervals[key] = {
        updatedAt: parsed.updatedAt || null,
        count: parsed.count || 0,
        latest: parsed.latest || null,
      };
    } catch (err) {
      if (err.code === 'ENOENT') {
        summary.intervals[key] = { updatedAt: null, count: 0, latest: null };
      } else {
        throw err;
      }
    }
  }

  await atomicWrite(getLatestJsonPath(), `${JSON.stringify(summary, null, 2)}\n`);
  return summary;
}

export async function writeJsonFile(filePath, data) {
  await atomicWrite(filePath, `${JSON.stringify(data, null, 2)}\n`);
}
