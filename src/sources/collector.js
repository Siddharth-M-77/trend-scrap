import {
  DATA_SOURCE,
  POLL_INTERVAL_MS,
  TELEGRAM_BOT_TOKEN,
  TELEGRAM_CHAT_ID,
  getSelectedIntervals,
} from '../config.js';
import { fetchFromRngSource } from './rngSource.js';
import { fetchFromFeedSource } from './feedSource.js';

async function sendTelegramAlert(message) {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return;
  try {
    await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: TELEGRAM_CHAT_ID,
        text: message,
      }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Ignore alert delivery failures
  }
}

export function createCollector(store, { sourceMode = DATA_SOURCE, intervals = getSelectedIntervals() } = {}) {
  let timer = null;
  let running = false;
  const lastLoggedIssue = new Map();
  const alertSentAt = new Map();

  const status = {
    sourceMode,
    pollIntervalMs: POLL_INTERVAL_MS,
    startedAt: null,
    lastTickAt: null,
    intervals: {},
  };

  for (const item of intervals) {
    status.intervals[item.key] = {
      gameCode: item.gameCode,
      seconds: item.seconds,
      lastSuccessAt: null,
      lastError: null,
      consecutiveErrors: 0,
      lastIssue: null,
      lastNumber: null,
      lastSource: null,
      stale: false,
    };
  }

  async function fetchInterval(interval) {
    if (sourceMode === 'feed') {
      return fetchFromFeedSource(interval);
    }
    return fetchFromRngSource(interval);
  }

  async function maybeAlert(key, message) {
    const prev = alertSentAt.get(key) || 0;
    // Dedupe alerts to once every 10 minutes per interval
    if (Date.now() - prev < 10 * 60_000) return;
    alertSentAt.set(key, Date.now());
    await sendTelegramAlert(message);
  }

  async function tick({ logOnlyChanges = true } = {}) {
    if (running) return;
    running = true;
    status.lastTickAt = new Date().toISOString();

    try {
      const outcomes = await Promise.allSettled(
        intervals.map(async (interval) => {
          const { records, meta } = await fetchInterval(interval);
          const saved = await store.saveDrawResults(interval, records, meta);
          return { interval, saved, meta };
        })
      );

      for (let i = 0; i < intervals.length; i += 1) {
        const interval = intervals[i];
        const outcome = outcomes[i];
        const entry = status.intervals[interval.key];

        if (outcome.status === 'fulfilled') {
          const { saved, meta } = outcome.value;
          entry.lastSuccessAt = saved.updatedAt;
          entry.lastError = null;
          entry.consecutiveErrors = 0;
          entry.lastIssue = saved.latest?.issue || null;
          entry.lastNumber = saved.latest?.number ?? null;
          entry.lastSource = meta.lastSource;
          entry.stale = false;

          const changed =
            saved.addedCount > 0 || lastLoggedIssue.get(interval.key) !== entry.lastIssue;
          if (!logOnlyChanges || changed) {
            lastLoggedIssue.set(interval.key, entry.lastIssue);
            console.log(
              `[collector:${sourceMode}] ${interval.key} | new=${saved.addedCount} | total=${saved.totalCount} | latest=${saved.latest?.issue}:${saved.latest?.number}(${saved.latest?.size},${saved.latest?.color})`
            );
          }
        } else {
          const msg = outcome.reason?.message || String(outcome.reason);
          entry.lastError = msg;
          entry.consecutiveErrors += 1;
          entry.stale = entry.consecutiveErrors >= 3;
          console.error(`[collector:${sourceMode}] ${interval.key} failed (#${entry.consecutiveErrors}): ${msg}`);
          if (entry.consecutiveErrors === 3) {
            maybeAlert(interval.key, `⚠️ WinGo Collector Alert (${interval.gameCode}): ${msg}`);
          }
        }
      }
    } finally {
      running = false;
    }
  }

  function start() {
    if (timer) return;
    status.startedAt = new Date().toISOString();
    console.log(
      `[collector] Starting | DATA_SOURCE=${sourceMode} | STORAGE_MODE=${store.mode} | pollMs=${POLL_INTERVAL_MS} | intervals=${intervals.map((i) => i.key).join(',')}`
    );
    tick({ logOnlyChanges: true });
    timer = setInterval(() => tick({ logOnlyChanges: true }), POLL_INTERVAL_MS);
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function getStatus() {
    const now = Date.now();
    const out = {};
    for (const [key, entry] of Object.entries(status.intervals)) {
      const lastOkMs = entry.lastSuccessAt ? new Date(entry.lastSuccessAt).getTime() : 0;
      const lagMs = lastOkMs ? now - lastOkMs : null;
      const maxLagMs = Math.max(20_000, POLL_INTERVAL_MS * 6);
      out[key] = {
        ...entry,
        lagMs,
        stale: entry.stale || (lagMs !== null && lagMs > maxLagMs),
      };
    }
    return {
      sourceMode: status.sourceMode,
      storageMode: store.mode,
      pollIntervalMs: status.pollIntervalMs,
      startedAt: status.startedAt,
      lastTickAt: status.lastTickAt,
      intervals: out,
    };
  }

  return { start, stop, tick, getStatus };
}
