import { ALL_INTERVALS, DRAW_API_BASES } from '../config.js';
import { extractRecordsFromPayload, filterRecordsForInterval } from '../normalizer.js';

async function fetchJsonWithTimeout(url, timeoutMs = 8000) {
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

/**
 * Fetch draw history + metadata from configured JSON feed bases with automatic multi-mirror failover.
 */
export async function fetchFromFeedSource(interval, { bases = DRAW_API_BASES } = {}) {
  const errors = [];

  for (const base of bases) {
    const historyUrl = `${base}/${interval.gameCode}/GetHistoryIssuePage.json`;
    const metaUrl = `${base}/${interval.gameCode}.json`;

    try {
      const [historyRes, metaRes] = await Promise.allSettled([
        fetchJsonWithTimeout(historyUrl),
        fetchJsonWithTimeout(metaUrl),
      ]);

      if (historyRes.status !== 'fulfilled') {
        throw historyRes.reason;
      }

      const rawRecords = extractRecordsFromPayload(historyRes.value, interval.key, historyUrl);
      const records = filterRecordsForInterval(rawRecords, interval, ALL_INTERVALS);
      if (records.length === 0) {
        throw new Error(`No valid records from ${historyUrl}`);
      }

      const metaJson = metaRes.status === 'fulfilled' ? metaRes.value : null;
      return {
        records: records.map((r) => ({
          ...r,
          gameCode: interval.gameCode,
          source: `feed:${base}`,
          drawEndTime: null,
        })),
        meta: {
          lastSource: `feed:${base}`,
          serviceTime: historyRes.value?.serviceTime || Date.now(),
          current: metaJson?.current || null,
          previous: metaJson?.previous || null,
          next: metaJson?.next || null,
        },
      };
    } catch (err) {
      errors.push(`${base}: ${err.message}`);
    }
  }

  throw new Error(`All feed mirrors failed for ${interval.gameCode} -> ${errors.join(' | ')}`);
}
