import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const PUBLIC_DIR = path.join(__dirname, 'public');
export const PROFILE_DIR = path.join(ROOT_DIR, '.browser-profile');
export const DISCOVERY_FILE = path.join(DATA_DIR, 'discovered-endpoints.json');

export const API_PORT = Number.parseInt(process.env.PORT || '3000', 10);
export const NODE_ENV = process.env.NODE_ENV || 'development';
export const TRUST_PROXY = parseTrustProxy(process.env.TRUST_PROXY ?? 'false');

// Pluggable storage: "file" (zero-setup local JSON + memory cache) or "mongo" (MongoDB + Redis)
export const STORAGE_MODE = (process.env.STORAGE_MODE || 'file').toLowerCase();
export const MONGO_URI = process.env.MONGO_URI || '';
export const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
export const REDIS_CACHE_HISTORY_LIMIT = Number.parseInt(process.env.REDIS_CACHE_HISTORY_LIMIT || '50', 10);
export const USAGE_LOG_TTL_DAYS = Number.parseInt(process.env.USAGE_LOG_TTL_DAYS || '14', 10);

// Pluggable data source: "rng" (provably-fair internal RNG engine) or "feed" (configured JSON feed bases)
export const DATA_SOURCE = (process.env.DATA_SOURCE || 'rng').toLowerCase();
export const RNG_SERVER_SEED = process.env.RNG_SERVER_SEED || '';
export const RNG_CLIENT_SEED = process.env.RNG_CLIENT_SEED || 'wingo-public-seed-v1';

// Admin auth key (REQUIRED in production; auto-generated ephemeral dev key logged if unset locally)
export const ADMIN_API_KEY = (process.env.ADMIN_API_KEY || '').trim();

// Feed settings (used when DATA_SOURCE=feed or by legacy scraper CLI)
export const DRAW_API_BASE = process.env.DRAW_API_BASE || 'https://draw.ar-lottery01.com/WinGo';
export const DRAW_API_BASES = parseList(process.env.DRAW_API_BASES || DRAW_API_BASE).map((u) =>
  u.replace(/\/+$/, '')
);
export const BASE_URL = process.env.BASE_URL || 'https://damanclub.bar/#/';
export const WINGO_URL =
  process.env.WINGO_URL || 'https://damanclub.bar/#/saasLottery/WinGo?gameCode=WinGo_30S&lottery=WinGo';
export const SITE_PHONE = process.env.SITE_PHONE || '';
export const SITE_PASSWORD = process.env.SITE_PASSWORD || '';
export const HEADLESS = process.env.HEADLESS === 'true';
export const BROWSER_CHANNEL = process.env.BROWSER_CHANNEL || '';

export const WRITE_CSV = process.env.WRITE_CSV !== 'false';
export const MAX_HISTORY_ROWS = Number.parseInt(process.env.MAX_HISTORY_ROWS || '500', 10);
export const MAX_USAGE_LOGS = Number.parseInt(process.env.MAX_USAGE_LOGS || '2000', 10);
export const POLL_INTERVAL_MS = Number.parseInt(process.env.POLL_INTERVAL_MS || '3000', 10);
export const WATCH_CYCLE_DELAY_MS = Number.parseInt(process.env.WATCH_CYCLE_DELAY_MS || '5000', 10);
export const AUTO_POLL = process.env.AUTO_POLL !== 'false';

// Allow public read-only dashboard routes `/api/wingo/*` (set false in strict SaaS prod if desired)
export const ENABLE_PUBLIC_DASHBOARD_API = process.env.ENABLE_PUBLIC_DASHBOARD_API !== 'false';

// Optional Telegram alert webhook when worker is stale/errors repeatedly
export const TELEGRAM_BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
export const TELEGRAM_CHAT_ID = (process.env.TELEGRAM_CHAT_ID || '').trim();

export const ALL_INTERVALS = [
  {
    key: '30s',
    label: 'WinGo 30s',
    gameCode: 'WinGo_30S',
    seconds: 30,
    issueCode: '10005',
    historyUrl: `${DRAW_API_BASE}/WinGo_30S/GetHistoryIssuePage.json`,
    metaUrl: `${DRAW_API_BASE}/WinGo_30S.json`,
    tabPatterns: [/win\s*go\s*30\s*s(ec)?/i, /\b30\s*s(ec)?\b/i, /\b30\s*秒/i],
  },
  {
    key: '1min',
    label: 'WinGo 1Min',
    gameCode: 'WinGo_1M',
    seconds: 60,
    issueCode: '10001',
    historyUrl: `${DRAW_API_BASE}/WinGo_1M/GetHistoryIssuePage.json`,
    metaUrl: `${DRAW_API_BASE}/WinGo_1M.json`,
    tabPatterns: [/win\s*go\s*1\s*m(in)?/i, /\b1\s*min(ute)?\b/i, /\b1\s*m\b/i, /\b1\s*分/i],
  },
  {
    key: '3min',
    label: 'WinGo 3Min',
    gameCode: 'WinGo_3M',
    seconds: 180,
    issueCode: '10002',
    historyUrl: `${DRAW_API_BASE}/WinGo_3M/GetHistoryIssuePage.json`,
    metaUrl: `${DRAW_API_BASE}/WinGo_3M.json`,
    tabPatterns: [/win\s*go\s*3\s*m(in)?/i, /\b3\s*min(ute)?\b/i, /\b3\s*m\b/i, /\b3\s*分/i],
  },
  {
    key: '5min',
    label: 'WinGo 5Min',
    gameCode: 'WinGo_5M',
    seconds: 300,
    issueCode: '10003',
    historyUrl: `${DRAW_API_BASE}/WinGo_5M/GetHistoryIssuePage.json`,
    metaUrl: `${DRAW_API_BASE}/WinGo_5M.json`,
    tabPatterns: [/win\s*go\s*5\s*m(in)?/i, /\b5\s*min(ute)?\b/i, /\b5\s*m\b/i, /\b5\s*分/i],
  },
];

export const VALID_GAME_CODES = ALL_INTERVALS.map((i) => i.gameCode);

export function resolveInterval(input) {
  const value = String(input || '').trim().toLowerCase();
  if (!value) return null;
  return (
    ALL_INTERVALS.find(
      (i) =>
        i.key === value ||
        i.gameCode.toLowerCase() === value ||
        i.label.toLowerCase().replaceAll(/\s+/g, '') === value.replaceAll(/\s+/g, '') ||
        (value === '1m' && i.key === '1min') ||
        (value === '3m' && i.key === '3min') ||
        (value === '5m' && i.key === '5min') ||
        (value === '30sec' && i.key === '30s')
    ) || null
  );
}

export function getSelectedIntervals() {
  const raw = (process.env.INTERVALS || '').trim();
  if (!raw) return ALL_INTERVALS;
  const wanted = new Set(parseList(raw).map((s) => s.toLowerCase()));
  const filtered = ALL_INTERVALS.filter(
    (item) => wanted.has(item.key) || wanted.has(item.gameCode.toLowerCase())
  );
  if (filtered.length === 0) {
    throw new Error(
      `Invalid INTERVALS="${raw}". Use a comma-separated subset of: ${ALL_INTERVALS.map((i) => i.key).join(', ')}`
    );
  }
  return filtered;
}

export function parseList(raw) {
  return String(raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseTrustProxy(raw) {
  const val = String(raw).trim().toLowerCase();
  if (val === 'true') return true;
  if (val === 'false' || val === '') return false;
  const n = Number.parseInt(val, 10);
  if (Number.isInteger(n) && n >= 0) return n;
  return raw;
}

export const WINGO_API_REGEX = process.env.WINGO_API_PATTERN
  ? new RegExp(process.env.WINGO_API_PATTERN, 'i')
  : /(GetHistoryIssuePage|WinGo_\w+\.json|emerd|wingo|game.*history|noaverage|lottery.*result|issue.*list)/i;

export const SELECTORS = {
  wingoEntryText: [/win\s*go/i, /wingo/i],
  gameHistoryTabText: [/game\s*history/i, /history/i, /result/i],
  historyRowCandidates: [
    '.GameRecord__C-body .van-row',
    '.record-body .van-row',
    '.GameList__C-item',
    '[class*="GameRecord"] [class*="body"] [class*="row"]',
    '[class*="record"] [class*="body"] [class*="row"]',
    'table tbody tr',
  ],
};
