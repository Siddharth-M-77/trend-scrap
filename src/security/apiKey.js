import crypto from 'node:crypto';

const KEY_PREFIX = 'wga_live_';

/**
 * Generate a cryptographically strong API key, its SHA-256 hash, and a safe display prefix.
 * Only store `apiKeyHash` and `keyPrefix` in the database; return `apiKey` ONCE to admin.
 */
export function generateApiKey() {
  const secret = crypto.randomBytes(24).toString('base64url');
  const apiKey = `${KEY_PREFIX}${secret}`;
  return {
    apiKey,
    apiKeyHash: hashApiKey(apiKey),
    keyPrefix: apiKey.slice(0, 15) + '…',
  };
}

/**
 * Deterministic SHA-256 hex hash of an API key.
 */
export function hashApiKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey || ''), 'utf8').digest('hex');
}

/**
 * Constant-time string comparison for admin keys or hashed secrets.
 */
export function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Extract client API key from `x-api-key`, `Authorization: Bearer ...`, or `?key=` query param.
 */
export function extractApiKey(req) {
  const headerKey = req.get?.('x-api-key') || req.headers?.['x-api-key'];
  if (headerKey && String(headerKey).trim()) {
    return String(headerKey).trim();
  }

  const auth = req.get?.('authorization') || req.headers?.authorization;
  if (auth && /^bearer\s+/i.test(String(auth))) {
    return String(auth).replace(/^bearer\s+/i, '').trim();
  }

  if (req.query?.key && String(req.query.key).trim()) {
    return String(req.query.key).trim();
  }

  return '';
}
