import { ALL_INTERVALS, POLL_INTERVAL_MS, getSelectedIntervals } from './config.js';
import { extractRecordsFromPayload, filterRecordsForInterval, getIssueCode } from './normalizer.js';
import { saveIntervalRecords, updateLatestSummary } from './storage.js';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hasFlag(flag) {
  return process.argv.includes(flag);
}

function getArgValue(name) {
  const prefix = `--${name}=`;
  const match = process.argv.find((a) => a.startsWith(prefix));
  return match ? match.slice(prefix.length) : null;
}

async function fetchJsonWithTimeout(url, timeoutMs = 10000) {
  const sep = url.includes('?') ? '&' : '?';
  const res = await fetch(`${url}${sep}ts=${Date.now()}`, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      accept: 'application/json, text/plain, */*',
      'cache-control': 'no-cache',
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return res.json();
}

export async function fetchIntervalOnce(interval) {
  const [historyResult, metaResult] = await Promise.allSettled([
    fetchJsonWithTimeout(interval.historyUrl),
    fetchJsonWithTimeout(interval.metaUrl),
  ]);

  if (historyResult.status !== 'fulfilled') {
    throw historyResult.reason;
  }

  const rawRecords = extractRecordsFromPayload(historyResult.value, interval.key, interval.historyUrl);
  const records = filterRecordsForInterval(rawRecords, interval, ALL_INTERVALS);
  if (records.length === 0) {
    throw new Error(`No valid WinGo records returned from ${interval.historyUrl}`);
  }

  const metaJson = metaResult.status === 'fulfilled' ? metaResult.value : null;
  const serviceTime = historyResult.value?.serviceTime || null;

  const saved = await saveIntervalRecords(interval.key, records, {
    label: interval.label,
    gameCode: interval.gameCode,
    seconds: interval.seconds,
    issueCode: getIssueCode(records[0]?.issue) || interval.issueCode,
    lastSource: 'direct-api',
    serviceTime,
    current: metaJson?.current || null,
    previous: metaJson?.previous || null,
    next: metaJson?.next || null,
  });

  return saved;
}

const lastLoggedIssue = new Map();

export async function fetchAllIntervalsOnce(intervals = getSelectedIntervals(), { log = true, logOnlyChanges = false } = {}) {
  const outcomes = await Promise.allSettled(
    intervals.map((interval) => fetchIntervalOnce(interval))
  );

  const summary = [];
  for (let i = 0; i < intervals.length; i += 1) {
    const interval = intervals[i];
    const outcome = outcomes[i];
    if (outcome.status === 'fulfilled') {
      const saved = outcome.value;
      summary.push(saved);
      const latestIssue = saved.latest?.issue || null;
      const changed = saved.addedCount > 0 || lastLoggedIssue.get(interval.key) !== latestIssue;
      if (log && (!logOnlyChanges || changed)) {
        lastLoggedIssue.set(interval.key, latestIssue);
        console.log(
          `[api-poll] ${interval.key} | new=${saved.addedCount} | total=${saved.totalCount} | latest=${saved.latest?.issue}:${saved.latest?.number}(${saved.latest?.size},${saved.latest?.color})`
        );
      }
    } else {
      summary.push({ interval: interval.key, error: outcome.reason?.message || String(outcome.reason) });
      if (log) {
        console.error(`[api-poll] ${interval.key} failed: ${outcome.reason?.message || outcome.reason}`);
      }
    }
  }

  await updateLatestSummary(intervals.map((i) => i.key));
  return summary;
}

async function main() {
  const watchMode = hasFlag('--watch');
  const cliInterval = getArgValue('interval');
  const selectedIntervals = cliInterval
    ? getSelectedIntervals().filter((i) => i.key === cliInterval.toLowerCase())
    : getSelectedIntervals();

  if (selectedIntervals.length === 0) {
    throw new Error(`Interval "${cliInterval}" not found. Use: 30s, 1min, 3min, 5min`);
  }

  console.log(
    `[api-poll] Direct WinGo API poller | mode=${watchMode ? 'watch' : 'once'} | pollMs=${POLL_INTERVAL_MS} | intervals=${selectedIntervals.map((i) => i.key).join(',')}`
  );

  let stopping = false;
  const stop = () => {
    stopping = true;
    console.log('\n[api-poll] Stopping...');
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  do {
    await fetchAllIntervalsOnce(selectedIntervals, { log: true, logOnlyChanges: watchMode });
    if (watchMode && !stopping) {
      await sleep(POLL_INTERVAL_MS);
    }
  } while (watchMode && !stopping);
}

// Only run CLI when invoked directly (so server.js can import fetchAllIntervalsOnce)
const isDirectRun =
  process.argv[1] && new URL(`file://${process.argv[1]}`).href === import.meta.url;

if (isDirectRun) {
  main().catch((err) => {
    console.error('[api-poll] Fatal:', err.message);
    process.exitCode = 1;
  });
}
