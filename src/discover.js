import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { BASE_URL, DISCOVERY_FILE, WINGO_API_REGEX, WINGO_URL } from './config.js';
import { launchPersistentBrowser, tryPrefillLogin } from './browser.js';
import { extractRecordsFromPayload } from './normalizer.js';
import { writeJsonFile } from './storage.js';

function sanitizeUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    for (const key of ['token', 'access_token', 'auth', 'sign', 'signature', 'password']) {
      if (parsed.searchParams.has(key)) {
        parsed.searchParams.set(key, '[REDACTED]');
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

function summarizePayload(payload) {
  if (Array.isArray(payload)) {
    return { type: 'array', length: payload.length, sampleKeys: payload[0] && typeof payload[0] === 'object' ? Object.keys(payload[0]) : [] };
  }
  if (payload && typeof payload === 'object') {
    return { type: 'object', keys: Object.keys(payload) };
  }
  return { type: typeof payload };
}

async function main() {
  const targetUrl = WINGO_URL || BASE_URL;
  console.log(`\n[discover] Launching visible browser for: ${targetUrl}`);
  console.log('[discover] Session will be saved in ./.browser-profile\n');

  const { context, page } = await launchPersistentBrowser({ headless: false });
  const discovered = new Map();
  const visitedUrls = new Set();
  let lastUrl = targetUrl;
  let saveChain = Promise.resolve();

  function scheduleSave() {
    const snapshot = {
      savedAt: new Date().toISOString(),
      lastUrl,
      visitedUrls: Array.from(visitedUrls),
      endpoints: Array.from(discovered.values()),
    };
    saveChain = saveChain.then(() => writeJsonFile(DISCOVERY_FILE, snapshot)).catch(() => {});
  }

  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) {
      const url = frame.url();
      lastUrl = url;
      if (!visitedUrls.has(url)) {
        visitedUrls.add(url);
        console.log(`[nav] ${url}`);
        scheduleSave();
      }
    }
  });

  page.on('response', async (response) => {
    try {
      const contentType = response.headers()['content-type'] || '';
      if (!contentType.includes('application/json')) return;

      const req = response.request();
      const rawUrl = response.url();
      const payload = await response.json().catch(() => null);
      if (!payload) return;

      const matchedByName = WINGO_API_REGEX.test(rawUrl);
      const records = extractRecordsFromPayload(payload, 'unknown', rawUrl);
      if (!matchedByName && records.length === 0) return;

      const safeUrl = sanitizeUrl(rawUrl);
      const key = `${req.method()} ${safeUrl}`;
      discovered.set(key, {
        method: req.method(),
        url: safeUrl,
        status: response.status(),
        matchedByName,
        extractedRecordCount: records.length,
        sampleRecord: records[0] ? { ...records[0], raw: records[0].raw } : null,
        payloadSummary: summarizePayload(payload),
        capturedAt: new Date().toISOString(),
      });

      console.log(
        `[api] ${req.method()} ${safeUrl} | status=${response.status()} | wingoRecords=${records.length}`
      );
      scheduleSave();
    } catch {
      // Ignore closed-page or non-JSON responses during discovery
    }
  });

  await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
  const prefilled = await tryPrefillLogin(page);
  if (prefilled) {
    console.log('[discover] Prefilled phone/password from .env — please complete login & any verification manually.');
  }

  console.log('\n=== Steps ===');
  console.log('1. Browser window mein login karo (agar login screen aaye; CAPTCHA/OTP manually complete karo).');
  console.log('2. WinGo game section open karo.');
  console.log('3. Ek-ek karke sabhi tabs click karo: WinGo 30s, 1Min, 3Min, 5Min.');
  console.log('4. Har tab ka Game History load hone do (console mein [api] lines dikhengi).');
  console.log('5. Jab ho jaye, yahan terminal mein ENTER dabao.\n');

  const rl = readline.createInterface({ input, output });
  await rl.question('Press ENTER to save discovered endpoints and close browser... ');
  rl.close();

  const report = {
    savedAt: new Date().toISOString(),
    lastUrl: page.url(),
    visitedUrls: Array.from(visitedUrls),
    endpoints: Array.from(discovered.values()),
  };

  await writeJsonFile(DISCOVERY_FILE, report);
  console.log(`\n[discover] Saved ${report.endpoints.length} endpoints to ${DISCOVERY_FILE}`);
  console.log(`[discover] Last URL: ${report.lastUrl}`);
  console.log('[discover] Now run: npm run scrape   (or npm run watch)');

  await context.close();
}

main().catch((err) => {
  console.error('[discover] Failed:', err.message);
  process.exitCode = 1;
});
