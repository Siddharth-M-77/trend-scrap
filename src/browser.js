import fs from 'node:fs/promises';
import { chromium } from 'playwright';
import { BROWSER_CHANNEL, PROFILE_DIR, SITE_PASSWORD, SITE_PHONE } from './config.js';

export async function launchPersistentBrowser({ headless = false } = {}) {
  await fs.mkdir(PROFILE_DIR, { recursive: true });
  const options = {
    headless,
    viewport: { width: 430, height: 900 },
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    ignoreHTTPSErrors: false,
  };
  if (BROWSER_CHANNEL) {
    options.channel = BROWSER_CHANNEL;
  }

  const context = await chromium.launchPersistentContext(PROFILE_DIR, options);

  const page = context.pages()[0] || (await context.newPage());
  page.setDefaultTimeout(20000);
  return { context, page };
}

/**
 * Optionally prefill visible phone and password inputs if SITE_PHONE / SITE_PASSWORD are set in .env.
 * Does NOT click through CAPTCHA or anti-bot gates.
 */
export async function tryPrefillLogin(page) {
  if (!SITE_PHONE || !SITE_PASSWORD) return false;

  const phoneInput = page
    .locator('input[type="tel"], input[name*="phone" i], input[placeholder*="phone" i], input[placeholder*="number" i]')
    .first();
  const passwordInput = page.locator('input[type="password"]').first();

  const hasPhone = await phoneInput.isVisible().catch(() => false);
  const hasPassword = await passwordInput.isVisible().catch(() => false);

  if (hasPhone && hasPassword) {
    await phoneInput.fill(SITE_PHONE);
    await passwordInput.fill(SITE_PASSWORD);
    return true;
  }
  return false;
}

export async function looksLikeLoginPage(page) {
  const url = page.url();
  if (/\/login|\/signin/i.test(url)) return true;
  const passwordCount = await page.locator('input[type="password"]').count().catch(() => 0);
  return passwordCount > 0;
}
