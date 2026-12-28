const ISSUE_KEYS = [
  'issueNumber',
  'issuenumber',
  'issue_number',
  'issue',
  'period',
  'periodNumber',
  'period_number',
  'turnNum',
  'gameIssue',
  'drawIssue',
  'expect',
];

const NUMBER_KEYS = ['number', 'num', 'result', 'resultNumber', 'winNumber', 'openNumber', 'code'];
const COLOR_KEYS = ['color', 'colour', 'colors'];
const PREMIUM_KEYS = ['premium', 'sum', 'price', 'amount'];

/**
 * Derive standard WinGo Big/Small value from digit 0-9.
 * @param {number} num
 * @returns {'big' | 'small'}
 */
export function deriveSize(num) {
  return num >= 5 ? 'big' : 'small';
}

/**
 * Derive standard WinGo color from digit 0-9.
 * @param {number} num
 * @returns {string}
 */
export function deriveColor(num) {
  if (num === 0) return 'red,violet';
  if (num === 5) return 'green,violet';
  return num % 2 === 1 ? 'green' : 'red';
}

function pickFirst(obj, keys) {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined && obj[key] !== null && obj[key] !== '') {
      return obj[key];
    }
  }
  return undefined;
}

function parseDigit(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 9) {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^[0-9]$/.test(trimmed)) {
      return Number.parseInt(trimmed, 10);
    }
  }
  return null;
}

function normalizeColor(rawColor, num) {
  if (typeof rawColor === 'string' && rawColor.trim()) {
    return rawColor
      .trim()
      .toLowerCase()
      .replaceAll(/\s+/g, '')
      .replaceAll('/', ',');
  }
  if (Array.isArray(rawColor) && rawColor.length > 0) {
    return rawColor.map((c) => String(c).trim().toLowerCase()).join(',');
  }
  return deriveColor(num);
}

/**
 * Normalize a single candidate row into a canonical WinGo record.
 * Returns null if the object does not look like a WinGo result item.
 */
export function normalizeRow(raw, intervalKey, source = 'api', scrapedAt = new Date().toISOString()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  const rawIssue = pickFirst(raw, ISSUE_KEYS);
  const rawNumber = pickFirst(raw, NUMBER_KEYS);
  const issue = rawIssue !== undefined ? String(rawIssue).trim() : '';
  const num = parseDigit(rawNumber);

  // WinGo issue IDs are typically >= 6 digits/chars
  if (!issue || issue.length < 6 || num === null) return null;

  const rawColor = pickFirst(raw, COLOR_KEYS);
  const rawPremium = pickFirst(raw, PREMIUM_KEYS);

  return {
    issue,
    number: num,
    size: deriveSize(num),
    color: normalizeColor(rawColor, num),
    premium: rawPremium !== undefined ? String(rawPremium) : null,
    interval: intervalKey,
    source,
    scrapedAt,
    raw,
  };
}

/**
 * Recursively scan a JSON payload for arrays of WinGo-like result items.
 */
export function extractRecordsFromPayload(payload, intervalKey, sourceUrl = 'api', maxDepth = 6) {
  const found = [];
  const visited = new WeakSet();
  const scrapedAt = new Date().toISOString();

  function walk(node, depth) {
    if (!node || typeof node !== 'object' || depth > maxDepth) return;
    if (visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      const normalized = [];
      for (const item of node) {
        const rec = normalizeRow(item, intervalKey, `api:${sourceUrl}`, scrapedAt);
        if (rec) normalized.push(rec);
      }
      if (normalized.length > 0) {
        found.push(...normalized);
        return;
      }
      for (const item of node) {
        walk(item, depth + 1);
      }
      return;
    }

    for (const value of Object.values(node)) {
      walk(value, depth + 1);
    }
  }

  walk(payload, 0);
  return dedupeAndSort(found);
}

/**
 * Parse a DOM row text (e.g. "20261228100010123  7  Big  Green") into a WinGo record.
 */
export function parseDomRowText(text, intervalKey, scrapedAt = new Date().toISOString()) {
  if (!text || typeof text !== 'string') return null;
  const cleaned = text.replaceAll(/\s+/g, ' ').trim();

  // Issue number: 8-22 digits
  const issueMatch = cleaned.match(/\b(\d{8,22})\b/);
  if (!issueMatch) return null;
  const issue = issueMatch[1];

  const afterIssue = cleaned.slice(cleaned.indexOf(issue) + issue.length).trim();
  const numMatch = afterIssue.match(/\b([0-9])\b/);
  if (!numMatch) return null;
  const num = Number.parseInt(numMatch[1], 10);

  const lower = afterIssue.toLowerCase();
  const colors = [];
  if (lower.includes('red')) colors.push('red');
  if (lower.includes('green')) colors.push('green');
  if (lower.includes('violet') || lower.includes('purple')) colors.push('violet');

  return {
    issue,
    number: num,
    size: lower.includes('big') ? 'big' : lower.includes('small') ? 'small' : deriveSize(num),
    color: colors.length > 0 ? colors.join(',') : deriveColor(num),
    premium: null,
    interval: intervalKey,
    source: 'dom',
    scrapedAt,
    raw: { text: cleaned },
  };
}

/**
 * Compare issue strings newest-first using BigInt when purely numeric.
 */
export function compareIssuesDesc(a, b) {
  const sa = String(a.issue);
  const sb = String(b.issue);
  if (/^\d+$/.test(sa) && /^\d+$/.test(sb)) {
    const ba = BigInt(sa);
    const bb = BigInt(sb);
    if (bb > ba) return 1;
    if (bb < ba) return -1;
    return 0;
  }
  return sb.localeCompare(sa);
}

/**
 * Extract the 5-digit WinGo game type code (e.g. "10005" for 30s, "10001" for 1min,
 * "10002" for 3min, "10003" for 5min) from standard YYYYMMDD + 1000X + NNNN issues.
 */
export function getIssueCode(issue) {
  const s = String(issue || '').trim();
  const match = s.match(/^\d{8}(1000\d)\d{3,6}$/);
  return match ? match[1] : null;
}

/**
 * Filter records so rows belonging to a *different* interval's issue code are never saved.
 */
export function filterRecordsForInterval(records, targetInterval, allIntervals = []) {
  const knownCodes = new Set(allIntervals.map((i) => i.issueCode).filter(Boolean));
  const targetCode = targetInterval?.issueCode || null;

  return records.filter((rec) => {
    const code = getIssueCode(rec?.issue);
    if (!code) return true; // Keep if site uses a non-standard issue format
    if (targetCode && code === targetCode) return true;
    // Reject only if it clearly belongs to another interval's known code
    if (knownCodes.has(code) && code !== targetCode) return false;
    return true;
  });
}

export function dedupeAndSort(records) {
  const byIssue = new Map();
  for (const rec of records) {
    if (!rec || !rec.issue) continue;
    const existing = byIssue.get(rec.issue);
    if (!existing) {
      byIssue.set(rec.issue, rec);
    } else if (existing.source === 'dom' && rec.source !== 'dom') {
      // Prefer API-sourced record over DOM-sourced record for the same issue
      byIssue.set(rec.issue, rec);
    }
  }
  return Array.from(byIssue.values()).sort(compareIssuesDesc);
}
