import http from 'node:http';
import fs from 'node:fs/promises';
import { ALL_INTERVALS, API_PORT, AUTO_POLL, POLL_INTERVAL_MS, getSelectedIntervals } from './config.js';
import { fetchAllIntervalsOnce } from './scraper.js';
import { getIntervalJsonPath, getLatestJsonPath } from './storage.js';

const VALID_INTERVALS = new Set(ALL_INTERVALS.map((i) => i.key));

function sendJson(res, statusCode, body) {
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'cache-control': 'no-store',
  });
  res.end(`${JSON.stringify(body, null, 2)}\n`);
}

function sendHtml(res, html) {
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(html);
}

async function readJsonOrNull(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

async function readAllIntervalsData(limit = 10) {
  const out = {};
  for (const item of ALL_INTERVALS) {
    const data = await readJsonOrNull(getIntervalJsonPath(item.key));
    if (data) {
      out[item.key] = {
        interval: item.key,
        label: item.label,
        gameCode: item.gameCode,
        seconds: item.seconds,
        updatedAt: data.updatedAt,
        count: data.count,
        latest: data.latest,
        current: data.meta?.current || null,
        source: data.meta?.lastSource || 'direct-api',
        results: (data.results || []).slice(0, limit),
      };
    } else {
      out[item.key] = {
        interval: item.key,
        label: item.label,
        gameCode: item.gameCode,
        seconds: item.seconds,
        updatedAt: null,
        count: 0,
        latest: null,
        current: null,
        source: null,
        results: [],
      };
    }
  }
  return {
    serverTime: Date.now(),
    updatedAt: new Date().toISOString(),
    intervals: out,
  };
}

const DASHBOARD_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>WinGo Live Results — 30s / 1Min / 3Min / 5Min</title>
  <style>
    :root {
      --bg: #0b1120;
      --card: #131c31;
      --card2: #18233c;
      --border: #293654;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --red: #ef4444;
      --green: #22c55e;
      --violet: #a855f7;
      --blue: #3b82f6;
      --amber: #f59e0b;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 18px;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
      background: var(--bg);
      color: var(--text);
    }
    header {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-bottom: 16px;
      padding-bottom: 12px;
      border-bottom: 1px solid var(--border);
    }
    h1 { margin: 0; font-size: 20px; display: flex; align-items: center; gap: 10px; }
    .dot-live {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: var(--green);
      box-shadow: 0 0 10px var(--green);
      animation: pulse 1.6s infinite;
    }
    @keyframes pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.35; }
    }
    .meta { font-size: 12px; color: var(--muted); }
    .cards {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
      gap: 14px;
    }
    .panel {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 14px;
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }
    .panel-head {
      padding: 14px;
      background: var(--card2);
      border-bottom: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
    }
    .title { font-size: 16px; font-weight: 700; }
    .timer {
      font-family: ui-monospace, monospace;
      font-size: 15px;
      font-weight: 700;
      padding: 4px 10px;
      border-radius: 8px;
      background: #0b1120;
      border: 1px solid var(--border);
      color: var(--amber);
    }
    .latest-box {
      padding: 14px;
      display: flex;
      align-items: center;
      gap: 14px;
      border-bottom: 1px solid var(--border);
    }
    .num {
      width: 52px;
      height: 52px;
      border-radius: 50%;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 24px;
      font-weight: 800;
      color: #fff;
      flex-shrink: 0;
    }
    .num-sm {
      width: 28px;
      height: 28px;
      font-size: 14px;
    }
    .c-red { background: var(--red); }
    .c-green { background: var(--green); }
    .c-red-violet { background: linear-gradient(135deg, var(--red) 50%, var(--violet) 50%); }
    .c-green-violet { background: linear-gradient(135deg, var(--green) 50%, var(--violet) 50%); }
    .c-unknown { background: #475569; }
    .issue { font-family: ui-monospace, monospace; font-size: 13px; }
    .badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      background: #0b1120;
      border: 1px solid var(--border);
      margin-right: 4px;
      text-transform: capitalize;
    }
    .badge-big { color: #fbbf24; border-color: #78350f; }
    .badge-small { color: #60a5fa; border-color: #1e3a8a; }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    th, td {
      padding: 8px 12px;
      text-align: left;
      border-bottom: 1px solid rgba(41, 54, 84, 0.65);
      font-size: 12px;
    }
    tr:last-child td { border-bottom: none; }
    th {
      color: var(--muted);
      font-weight: 600;
      background: rgba(11, 17, 32, 0.45);
    }
    .running-bar {
      padding: 6px 14px;
      font-size: 11px;
      color: var(--muted);
      background: rgba(11, 17, 32, 0.55);
      border-bottom: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
    }
    .footer {
      margin-top: 16px;
      font-size: 12px;
      color: var(--muted);
      text-align: center;
    }
    .footer a { color: #60a5fa; }
    .err {
      background: #450a0a;
      border: 1px solid #991b1b;
      color: #fecaca;
      padding: 10px 14px;
      border-radius: 10px;
      margin-bottom: 14px;
      display: none;
    }
  </style>
</head>
<body>
  <header>
    <div>
      <h1><span class="dot-live"></span> WinGo Live Results (Direct API)</h1>
      <div class="meta">Source: draw.ar-lottery01.com (same live feed as damanclub.bar) — no login, auto-refreshing every 2s</div>
    </div>
    <div class="meta" id="status">Connecting...</div>
  </header>

  <div class="err" id="errBox"></div>
  <div class="cards" id="cards"></div>

  <div class="footer">
    JSON API:
    <a href="/api/wingo/all" target="_blank">/api/wingo/all</a> ·
    <a href="/api/wingo/30s" target="_blank">/api/wingo/30s</a> ·
    <a href="/api/wingo/1min" target="_blank">/api/wingo/1min</a> ·
    <a href="/api/wingo/3min" target="_blank">/api/wingo/3min</a> ·
    <a href="/api/wingo/5min" target="_blank">/api/wingo/5min</a>
  </div>

  <script>
    const INTERVALS = ['30s', '1min', '3min', '5min'];
    let lastData = null;
    let timeOffsetMs = 0;

    function colorClass(color) {
      if (!color) return 'c-unknown';
      const c = color.toLowerCase();
      if (c.includes('red') && c.includes('violet')) return 'c-red-violet';
      if (c.includes('green') && c.includes('violet')) return 'c-green-violet';
      if (c.includes('red')) return 'c-red';
      if (c.includes('green')) return 'c-green';
      return 'c-unknown';
    }

    function escapeHtml(val) {
      return String(val ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
    }

    function formatCountdown(endTime) {
      if (!endTime) return '--:--';
      const now = Date.now() + timeOffsetMs;
      const diffSec = Math.max(0, Math.floor((endTime - now) / 1000));
      const m = Math.floor(diffSec / 60);
      const s = diffSec % 60;
      return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    }

    function render() {
      if (!lastData) return;
      const cards = document.getElementById('cards');
      cards.innerHTML = INTERVALS.map(key => {
        const d = lastData.intervals?.[key] || {};
        const latest = d.latest;
        const current = d.current;
        const rows = d.results || [];

        const headHtml =
          '<div class="panel-head">' +
            '<div>' +
              '<div class="title">' + escapeHtml(d.label || ('WinGo ' + key)) + '</div>' +
              '<div class="meta">' + escapeHtml(d.gameCode || '') + ' · ' + (d.count || 0) + ' saved</div>' +
            '</div>' +
            '<div class="timer" data-end="' + (current?.endTime || '') + '">' + formatCountdown(current?.endTime) + '</div>' +
          '</div>';

        const runningHtml = current
          ? '<div class="running-bar"><span>Running: <strong>' + escapeHtml(current.issueNumber) + '</strong></span><span>Next draw</span></div>'
          : '';

        const latestHtml = latest
          ? '<div class="latest-box">' +
              '<span class="num ' + colorClass(latest.color) + '">' + escapeHtml(latest.number) + '</span>' +
              '<div>' +
                '<div class="meta">Latest Result</div>' +
                '<div class="issue" style="font-size:15px;font-weight:700;margin:2px 0">' + escapeHtml(latest.issue) + '</div>' +
                '<div>' +
                  '<span class="badge ' + (latest.size === 'big' ? 'badge-big' : 'badge-small') + '">' + escapeHtml(latest.size) + '</span>' +
                  '<span class="badge">' + escapeHtml(latest.color) + '</span>' +
                '</div>' +
              '</div>' +
            '</div>'
          : '<div class="latest-box"><span class="meta">Waiting for data...</span></div>';

        const tableHtml = rows.length
          ? '<table><thead><tr><th>Period</th><th>No.</th><th>Size</th><th>Color</th></tr></thead><tbody>' +
              rows.map(r =>
                '<tr>' +
                  '<td class="issue">' + escapeHtml(r.issue) + '</td>' +
                  '<td><span class="num num-sm ' + colorClass(r.color) + '">' + escapeHtml(r.number) + '</span></td>' +
                  '<td><span class="badge ' + (r.size === 'big' ? 'badge-big' : 'badge-small') + '">' + escapeHtml(r.size) + '</span></td>' +
                  '<td class="meta">' + escapeHtml(r.color) + '</td>' +
                '</tr>'
              ).join('') +
            '</tbody></table>'
          : '';

        return '<section class="panel">' + headHtml + runningHtml + latestHtml + tableHtml + '</section>';
      }).join('');
    }

    async function refresh() {
      const status = document.getElementById('status');
      const errBox = document.getElementById('errBox');
      try {
        const res = await fetch('/api/wingo/all?limit=10', { cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (data.serverTime) {
          timeOffsetMs = data.serverTime - Date.now();
        }
        lastData = data;
        errBox.style.display = 'none';
        status.textContent = 'Live · updated ' + new Date().toLocaleTimeString();
        render();
      } catch (err) {
        errBox.style.display = 'block';
        errBox.textContent = 'Refresh error: ' + err.message;
        status.textContent = 'Retrying...';
      }
    }

    // Update countdown timers every 1s smoothly without re-rendering full DOM
    setInterval(() => {
      document.querySelectorAll('.timer[data-end]').forEach(el => {
        const end = Number(el.dataset.end);
        if (end) el.textContent = formatCountdown(end);
      });
    }, 1000);

    refresh();
    setInterval(refresh, 2000);
  </script>
</body>
</html>
`;

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://localhost:${API_PORT}`);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    if (pathname === '/') {
      return sendHtml(res, DASHBOARD_HTML);
    }

    if (pathname === '/health') {
      return sendJson(res, 200, {
        ok: true,
        autoPoll: AUTO_POLL,
        pollIntervalMs: POLL_INTERVAL_MS,
        service: 'damanclub-wingo-scraper-api',
        endpoints: [
          '/',
          '/health',
          '/api/wingo/all',
          '/api/wingo/latest',
          '/api/wingo/30s',
          '/api/wingo/1min',
          '/api/wingo/3min',
          '/api/wingo/5min',
        ],
      });
    }

    if (pathname === '/api/wingo/all') {
      const limitParam = Number.parseInt(url.searchParams.get('limit') || '10', 10);
      const limit = Number.isInteger(limitParam) && limitParam > 0 ? Math.min(limitParam, 100) : 10;
      const all = await readAllIntervalsData(limit);
      return sendJson(res, 200, all);
    }

    if (pathname === '/api/wingo/latest') {
      const latest = await readJsonOrNull(getLatestJsonPath());
      if (!latest) {
        return sendJson(res, 404, { error: 'No data yet. Fetching from live API...' });
      }
      return sendJson(res, 200, latest);
    }

    const match = pathname.match(/^\/api\/wingo\/([^/]+)$/);
    if (match) {
      const interval = match[1].toLowerCase();
      if (!VALID_INTERVALS.has(interval)) {
        return sendJson(res, 400, {
          error: `Invalid interval "${interval}"`,
          validIntervals: Array.from(VALID_INTERVALS),
        });
      }
      const data = await readJsonOrNull(getIntervalJsonPath(interval));
      if (!data) {
        return sendJson(res, 404, { error: `No data yet for ${interval}.` });
      }
      const limitParam = url.searchParams.get('limit');
      if (limitParam) {
        const limit = Number.parseInt(limitParam, 10);
        if (Number.isInteger(limit) && limit > 0) {
          return sendJson(res, 200, {
            ...data,
            results: data.results.slice(0, limit),
          });
        }
      }
      return sendJson(res, 200, data);
    }

    return sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    return sendJson(res, 500, { error: err.message });
  }
});

let pollTimer = null;
let polling = false;

async function runPollTick() {
  if (polling) return;
  polling = true;
  try {
    await fetchAllIntervalsOnce(getSelectedIntervals(), { log: true, logOnlyChanges: true });
  } catch (err) {
    console.error('[auto-poll] Tick failed:', err.message);
  } finally {
    polling = false;
  }
}

server.listen(API_PORT, '127.0.0.1', () => {
  console.log(`[api] WinGo Live Dashboard running at http://localhost:${API_PORT}`);
  console.log(`[api] Auto-poll=${AUTO_POLL} every ${POLL_INTERVAL_MS}ms (30s, 1min, 3min, 5min)`);
  if (AUTO_POLL) {
    runPollTick();
    pollTimer = setInterval(runPollTick, POLL_INTERVAL_MS);
  }
});

function shutdown() {
  if (pollTimer) clearInterval(pollTimer);
  server.close(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
