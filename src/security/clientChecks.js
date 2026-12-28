/**
 * IP & Domain Whitelist verification helpers.
 * Supports verifyMode: "ip_only" | "domain_only" | "both" | "either"
 */

export const VALID_VERIFY_MODES = ['ip_only', 'domain_only', 'both', 'either'];

/**
 * Normalize an IP address: strips IPv4-mapped IPv6 prefix `::ffff:` and whitespace.
 */
export function normalizeIp(rawIp) {
  let ip = String(rawIp || '').trim();
  if (!ip) return '';
  // Handle comma-separated lists defensively
  if (ip.includes(',')) ip = ip.split(',')[0].trim();
  // Strip port from IPv4 like "1.2.3.4:54321"
  if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.split(':')[0];
  }
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  if (ip === '::1') {
    return '127.0.0.1';
  }
  return ip.toLowerCase();
}

function ipv4ToInt(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number.parseInt(part, 10);
    if (n < 0 || n > 255) return null;
    num = (num << 8) | n;
  }
  return num >>> 0;
}

/**
 * Check if `clientIp` matches a whitelist entry (exact IP, `*`, or IPv4 CIDR like `203.0.113.0/24`).
 */
export function matchesIpEntry(clientIp, entry) {
  const ip = normalizeIp(clientIp);
  const rawEntry = String(entry || '').trim().toLowerCase();
  if (!ip || !rawEntry) return false;
  if (rawEntry === '*') return true;

  if (rawEntry.includes('/')) {
    const [baseRaw, bitsRaw] = rawEntry.split('/');
    const base = normalizeIp(baseRaw);
    const bits = Number.parseInt(bitsRaw, 10);
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false;
    const ipInt = ipv4ToInt(ip);
    const baseInt = ipv4ToInt(base);
    if (ipInt === null || baseInt === null) return false;
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (ipInt & mask) === (baseInt & mask);
  }

  return ip === normalizeIp(rawEntry);
}

export function isIpAllowed(clientIp, allowedIps = []) {
  if (!Array.isArray(allowedIps) || allowedIps.length === 0) return false;
  return allowedIps.some((entry) => matchesIpEntry(clientIp, entry));
}

/**
 * Extract lowercase hostname from a URL, Origin header, Referer header, or bare domain string.
 * e.g. "https://App.Example.com:8080/path" -> "app.example.com"
 */
export function normalizeDomain(raw) {
  const value = String(raw || '').trim().toLowerCase();
  if (!value) return '';
  if (value === '*') return '*';

  // Wildcard domain entry like "*.example.com"
  if (value.startsWith('*.')) {
    const host = value.slice(2).split('/')[0].split(':')[0].trim();
    return host ? `*.${host}` : '';
  }

  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//.test(value) ? value : `https://${value}`;
    const parsed = new URL(withScheme);
    return parsed.hostname.toLowerCase();
  } catch {
    return value.split('/')[0].split(':')[0].trim();
  }
}

/**
 * Extract request hostname from Origin or Referer headers (never trusting spoofable query params by default).
 */
export function extractRequestDomain(req) {
  const origin = req.get?.('origin') || req.headers?.origin || '';
  if (origin) return normalizeDomain(origin);

  const referer = req.get?.('referer') || req.headers?.referer || '';
  if (referer) return normalizeDomain(referer);

  return '';
}

export function matchesDomainEntry(requestDomain, entry) {
  const host = normalizeDomain(requestDomain);
  const pattern = normalizeDomain(entry);
  if (!host || !pattern) return false;
  if (pattern === '*') return true;

  if (pattern.startsWith('*.')) {
    const suffix = pattern.slice(2);
    return host === suffix || host.endsWith(`.${suffix}`);
  }

  return host === pattern;
}

export function isDomainAllowed(requestDomain, allowedDomains = []) {
  if (!Array.isArray(allowedDomains) || allowedDomains.length === 0) return false;
  if (!requestDomain) return false;
  return allowedDomains.some((entry) => matchesDomainEntry(requestDomain, entry));
}

/**
 * Verify client IP and/or Domain according to `verifyMode`.
 * - "ip_only":     request IP MUST be in allowedIps
 * - "domain_only": Origin/Referer hostname MUST be in allowedDomains
 * - "both":        BOTH IP and Domain MUST match
 * - "either":      At least one of IP or Domain MUST match
 */
export function checkAccessPolicy({ verifyMode = 'ip_only', clientIp, requestDomain, allowedIps = [], allowedDomains = [] }) {
  const mode = VALID_VERIFY_MODES.includes(verifyMode) ? verifyMode : 'ip_only';
  const ipOk = isIpAllowed(clientIp, allowedIps);
  const domainOk = isDomainAllowed(requestDomain, allowedDomains);

  if (mode === 'ip_only') {
    if (ipOk) return { allowed: true, reason: null, ipOk, domainOk };
    return {
      allowed: false,
      reason: allowedIps.length === 0
        ? 'No allowed IPs configured for this API key'
        : `IP ${clientIp || 'unknown'} is not whitelisted`,
      ipOk,
      domainOk,
    };
  }

  if (mode === 'domain_only') {
    if (domainOk) return { allowed: true, reason: null, ipOk, domainOk };
    return {
      allowed: false,
      reason: !requestDomain
        ? 'Missing Origin/Referer header required for domain_only verification'
        : `Domain ${requestDomain} is not whitelisted`,
      ipOk,
      domainOk,
    };
  }

  if (mode === 'both') {
    if (ipOk && domainOk) return { allowed: true, reason: null, ipOk, domainOk };
    const parts = [];
    if (!ipOk) parts.push(`IP ${clientIp || 'unknown'} not whitelisted`);
    if (!domainOk) {
      parts.push(requestDomain ? `Domain ${requestDomain} not whitelisted` : 'Missing Origin/Referer header');
    }
    return { allowed: false, reason: parts.join(' & '), ipOk, domainOk };
  }

  // "either"
  if (ipOk || domainOk) return { allowed: true, reason: null, ipOk, domainOk };
  return {
    allowed: false,
    reason: `Neither IP (${clientIp || 'unknown'}) nor domain (${requestDomain || 'none'}) is whitelisted`,
    ipOk,
    domainOk,
  };
}

/**
 * Clean & normalize string arrays submitted from Admin UI/API (comma-separated string or array).
 */
export function normalizeStringList(input, normalizer = (x) => x) {
  const arr = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(/[\n,]/)
      : [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const cleaned = normalizer(String(item || '').trim());
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}
