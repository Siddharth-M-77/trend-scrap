import crypto from 'node:crypto';
import { RNG_CLIENT_SEED, RNG_SERVER_SEED } from '../config.js';
import { deriveColor, deriveSize } from '../normalizer.js';

let cachedServerSeed = RNG_SERVER_SEED || '';
let cachedSeedHash = '';

function getServerSeed() {
  if (!cachedServerSeed) {
    cachedServerSeed = crypto.randomBytes(32).toString('hex');
    console.warn(
      '[rng] RNG_SERVER_SEED not set in .env — generated ephemeral seed for this process (set RNG_SERVER_SEED for deterministic restarts).'
    );
  }
  if (!cachedSeedHash) {
    cachedSeedHash = crypto.createHash('sha256').update(cachedServerSeed).digest('hex');
  }
  return { serverSeed: cachedServerSeed, serverSeedHash: cachedSeedHash };
}

function formatUtcDate(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

/**
 * Compute deterministic WinGo issue metadata for a given timestamp and interval.
 */
export function computeIssueInfo(interval, atMs = Date.now()) {
  const intervalMs = interval.seconds * 1000;
  const startMs = Math.floor(atMs / intervalMs) * intervalMs;
  const endMs = startMs + intervalMs;

  const startDate = new Date(startMs);
  const midnightUtc = Date.UTC(
    startDate.getUTCFullYear(),
    startDate.getUTCMonth(),
    startDate.getUTCDate()
  );
  const periodIndex = Math.floor((startMs - midnightUtc) / intervalMs) + 1;
  const issueNumber = `${formatUtcDate(startDate)}${interval.issueCode}${String(periodIndex).padStart(4, '0')}`;

  return { issueNumber, startTime: startMs, endTime: endMs };
}

/**
 * Provably-fair deterministic HMAC-SHA256 draw digit (0..9) for a settled round.
 */
export function computeFairDigit(serverSeed, clientSeed, gameCode, issueNumber) {
  const message = `${clientSeed}:${gameCode}:${issueNumber}`;
  const hash = crypto.createHmac('sha256', serverSeed).update(message).digest('hex');
  // Take first 8 hex chars (32-bit unsigned int) mod 10
  const val = Number.parseInt(hash.slice(0, 8), 16);
  const digit = val % 10;
  return { digit, hash };
}

/**
 * Generate the last `historyCount` settled provably-fair draws + live current/next timer metadata.
 */
export async function fetchFromRngSource(interval, { historyCount = 10, nowMs = Date.now() } = {}) {
  const { serverSeed, serverSeedHash } = getServerSeed();
  const intervalMs = interval.seconds * 1000;

  const current = computeIssueInfo(interval, nowMs);
  const previous = computeIssueInfo(interval, current.startTime - intervalMs);
  const next = computeIssueInfo(interval, current.endTime);

  const records = [];
  for (let offset = 1; offset <= historyCount; offset += 1) {
    const info = computeIssueInfo(interval, current.startTime - offset * intervalMs);
    const { digit, hash } = computeFairDigit(
      serverSeed,
      RNG_CLIENT_SEED,
      interval.gameCode,
      info.issueNumber
    );
    records.push({
      issue: info.issueNumber,
      number: digit,
      size: deriveSize(digit),
      color: deriveColor(digit),
      premium: String(digit),
      interval: interval.key,
      gameCode: interval.gameCode,
      source: 'rng',
      proof: {
        serverSeedHash,
        clientSeed: RNG_CLIENT_SEED,
        hash,
      },
      drawEndTime: info.endTime,
      scrapedAt: new Date(info.endTime).toISOString(),
    });
  }

  return {
    records,
    meta: {
      lastSource: 'rng',
      serviceTime: nowMs,
      current,
      previous,
      next,
      serverSeedHash,
    },
  };
}
