import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const PROFILE_DIR = path.join(ROOT_DIR, '.browser-profile');
export const DISCOVERY_FILE = path.join(DATA_DIR, 'discovered-endpoints.json');

export const DRAW_API_BASE = process.env.DRAW_API_BASE || 'https://draw.ar-lottery01.com/WinGo';
export const BASE_URL = process.env.BASE_URL || 'https://damanclub.bar/#/';
export const WINGO_URL =
  process.env.WINGO_URL || 'https://damanclub.bar/#/saasLottery/WinGo?gameCode=WinGo_30S&lottery=WinGo';
export const SITE_PHONE = process.env.SITE_PHONE || '';
export const SITE_PASSWORD = process.env.SITE_PASSWORD || '';
export const HEADLESS = process.env.HEADLESS === 'true';
export const BROWSER_CHANNEL = process.env.BROWSER_CHANNEL || '';
export const WRITE_CSV = process.env.WRITE_CSV !== 'false';
export const MAX_HISTORY_ROWS = Number.parseInt(process.env.MAX_HISTORY_ROWS || '500', 10);
export const POLL_INTERVAL_MS = Number.parseInt(process.env.POLL_INTERVAL_MS || '3000', 10);
export const WATCH_CYCLE_DELAY_MS = Number.parseInt(process.env.WATCH_CYCLE_DELAY_MS || '5000', 10);
export const AUTO_POLL = process.env.AUTO_POLL !== 'false';
export const API_PORT = Number.parseInt(process.env.PORT || '3000', 10);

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

export function getSelectedIntervals() {
  const raw = (process.env.INTERVALS || '').trim();
  if (!raw) return ALL_INTERVALS;
  const wanted = new Set(
    raw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
  const filtered = ALL_INTERVALS.filter((item) => wanted.has(item.key));
  if (filtered.length === 0) {
    throw new Error(
      `Invalid INTERVALS="${raw}". Use a comma-separated subset of: ${ALL_INTERVALS.map((i) => i.key).join(', ')}`
    );
  }
  return filtered;
}

export const WINGO_API_REGEX = process.env.WINGO_API_PATTERN
  ? new RegExp(process.env.WINGO_API_PATTERN, 'i')
  : /(GetHistoryIssuePage|WinGo_\w+\.json|emerd|wingo|game.*history|noaverage|lottery.*result|issue.*list)/i;

// Common DOM selectors used across WinGo-style Vue/SPA layouts (browser fallback)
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
