import test from 'node:test';
import assert from 'node:assert/strict';
import { generateApiKey, hashApiKey, timingSafeEqualStr } from '../src/security/apiKey.js';
import {
  checkAccessPolicy,
  isDomainAllowed,
  isIpAllowed,
  normalizeDomain,
  normalizeIp,
} from '../src/security/clientChecks.js';
import { computeFairDigit, computeIssueInfo } from '../src/sources/rngSource.js';
import { ALL_INTERVALS } from '../src/config.js';

test('generateApiKey returns prefixed key, SHA-256 hash, and masked prefix', () => {
  const { apiKey, apiKeyHash, keyPrefix } = generateApiKey();
  assert.ok(apiKey.startsWith('wga_live_'));
  assert.equal(apiKeyHash, hashApiKey(apiKey));
  assert.equal(apiKeyHash.length, 64);
  assert.ok(keyPrefix.endsWith('…'));
  assert.equal(timingSafeEqualStr(apiKeyHash, hashApiKey(apiKey)), true);
  assert.equal(timingSafeEqualStr(apiKeyHash, hashApiKey('wrong')), false);
});

test('IP normalization and exact/CIDR whitelist matching', () => {
  assert.equal(normalizeIp('::ffff:192.168.1.10'), '192.168.1.10');
  assert.equal(normalizeIp('::1'), '127.0.0.1');
  assert.equal(normalizeIp('203.0.113.5:44321'), '203.0.113.5');

  assert.equal(isIpAllowed('72.61.237.185', ['72.61.237.185']), true);
  assert.equal(isIpAllowed('::ffff:72.61.237.185', ['72.61.237.185']), true);
  assert.equal(isIpAllowed('203.0.113.42', ['203.0.113.0/24']), true);
  assert.equal(isIpAllowed('203.0.114.42', ['203.0.113.0/24']), false);
  assert.equal(isIpAllowed('1.1.1.1', []), false);
});

test('Domain normalization and exact/wildcard matching', () => {
  assert.equal(normalizeDomain('https://App.RoyalGames.com:8443/win'), 'app.royalgames.com');
  assert.equal(isDomainAllowed('royalgames.com', ['royalgames.com']), true);
  assert.equal(isDomainAllowed('api.royalgames.com', ['*.royalgames.com']), true);
  assert.equal(isDomainAllowed('royalgames.com', ['*.royalgames.com']), true);
  assert.equal(isDomainAllowed('evilroyalgames.com', ['*.royalgames.com']), false);
  assert.equal(isDomainAllowed('', ['royalgames.com']), false);
});

test('checkAccessPolicy enforces ip_only, domain_only, both, and either accurately', () => {
  const base = { allowedIps: ['10.0.0.1'], allowedDomains: ['app.example.com'] };

  // ip_only
  assert.equal(checkAccessPolicy({ ...base, verifyMode: 'ip_only', clientIp: '10.0.0.1', requestDomain: '' }).allowed, true);
  assert.equal(checkAccessPolicy({ ...base, verifyMode: 'ip_only', clientIp: '10.0.0.2', requestDomain: 'app.example.com' }).allowed, false);

  // domain_only
  assert.equal(checkAccessPolicy({ ...base, verifyMode: 'domain_only', clientIp: '10.0.0.2', requestDomain: 'app.example.com' }).allowed, true);
  assert.equal(checkAccessPolicy({ ...base, verifyMode: 'domain_only', clientIp: '10.0.0.1', requestDomain: '' }).allowed, false);

  // both
  assert.equal(checkAccessPolicy({ ...base, verifyMode: 'both', clientIp: '10.0.0.1', requestDomain: 'app.example.com' }).allowed, true);
  assert.equal(checkAccessPolicy({ ...base, verifyMode: 'both', clientIp: '10.0.0.1', requestDomain: '' }).allowed, false);
  assert.equal(checkAccessPolicy({ ...base, verifyMode: 'both', clientIp: '10.0.0.2', requestDomain: 'app.example.com' }).allowed, false);

  // either
  assert.equal(checkAccessPolicy({ ...base, verifyMode: 'either', clientIp: '10.0.0.1', requestDomain: '' }).allowed, true);
  assert.equal(checkAccessPolicy({ ...base, verifyMode: 'either', clientIp: '10.0.0.2', requestDomain: 'app.example.com' }).allowed, true);
  assert.equal(checkAccessPolicy({ ...base, verifyMode: 'either', clientIp: '10.0.0.2', requestDomain: 'evil.com' }).allowed, false);
});

test('provably-fair RNG produces deterministic digits and aligned issues', () => {
  const interval = ALL_INTERVALS.find((i) => i.key === '1min');
  const info = computeIssueInfo(interval, Date.UTC(2026, 11, 28, 10, 5, 12));
  assert.equal(info.issueNumber, '20261228100010606');
  const a = computeFairDigit('seed-secret', 'client-public', 'WinGo_1M', info.issueNumber);
  const b = computeFairDigit('seed-secret', 'client-public', 'WinGo_1M', info.issueNumber);
  assert.equal(a.digit, b.digit);
  assert.equal(a.hash, b.hash);
  assert.ok(a.digit >= 0 && a.digit <= 9);
});
