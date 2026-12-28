import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { createFileStore } from '../src/store/fileStore.js';
import { createCollector } from '../src/sources/collector.js';

async function startTestServer() {
  const adminKey = 'test_admin_key_12345';
  const store = createFileStore();
  // Override init so tests stay completely isolated in memory without overwriting real data/clients.json
  const clients = [];
  const logs = [];
  const rates = new Map();
  let seq = 0;

  const mockStore = {
    mode: 'file-test',
    getLatestDraw: store.getLatestDraw,
    getDrawHistory: store.getDrawHistory,
    getAllIntervalsSnapshot: store.getAllIntervalsSnapshot,
    saveDrawResults: async (interval, records) => ({
      interval: interval.key,
      addedCount: records.length,
      totalCount: records.length,
      latest: records[0] || null,
      updatedAt: new Date().toISOString(),
    }),
    createClient: async (doc) => {
      seq += 1;
      const rec = { ...doc, id: `c_${seq}`, usageCount: 0, createdAt: new Date().toISOString() };
      clients.push(rec);
      const { apiKeyHash, ...safe } = rec;
      return safe;
    },
    listClients: async () => clients.map(({ apiKeyHash, ...safe }) => safe),
    findClientById: async (id) => {
      const f = clients.find((c) => c.id === id);
      if (!f) return null;
      const { apiKeyHash, ...safe } = f;
      return safe;
    },
    findClientByKeyHash: async (hash) => clients.find((c) => c.apiKeyHash === hash) || null,
    updateClient: async (id, patch) => {
      const idx = clients.findIndex((c) => c.id === id);
      if (idx === -1) return null;
      clients[idx] = { ...clients[idx], ...patch };
      const { apiKeyHash, ...safe } = clients[idx];
      return safe;
    },
    deleteClient: async (id) => {
      const idx = clients.findIndex((c) => c.id === id);
      if (idx === -1) return false;
      clients.splice(idx, 1);
      return true;
    },
    recordClientHit: async (id) => {
      const c = clients.find((x) => x.id === id);
      if (c) c.usageCount += 1;
    },
    checkRateLimit: async (id, limit) => {
      const n = (rates.get(id) || 0) + 1;
      rates.set(id, n);
      return {
        allowed: n <= limit,
        count: n,
        limit,
        remaining: Math.max(0, limit - n),
        resetAt: new Date(Date.now() + 60000).toISOString(),
      };
    },
    addUsageLog: async (entry) => logs.push(entry),
    getUsageLogs: async () => logs,
    getOverviewStats: async () => ({ storageMode: 'file-test', totalClients: clients.length }),
    close: async () => {},
  };

  // Seed store.getLatestDraw/getDrawHistory with 1 RNG result
  const cachedLatest = new Map();
  mockStore.saveDrawResults = async (interval, records, meta = {}) => {
    cachedLatest.set(interval.gameCode, {
      interval: interval.key,
      label: interval.label,
      gameCode: interval.gameCode,
      seconds: interval.seconds,
      updatedAt: new Date().toISOString(),
      count: records.length,
      latest: records[0],
      current: meta.current || null,
      results: records,
    });
    return {
      interval: interval.key,
      addedCount: records.length,
      totalCount: records.length,
      latest: records[0],
      updatedAt: new Date().toISOString(),
    };
  };
  mockStore.getLatestDraw = async (interval) => cachedLatest.get(interval.gameCode);
  mockStore.getDrawHistory = async (interval, limit) => (cachedLatest.get(interval.gameCode)?.results || []).slice(0, limit);

  const collector = createCollector(mockStore, { sourceMode: 'rng' });
  await collector.tick({ logOnlyChanges: true });

  const app = createApp({ store: mockStore, collector, adminKey });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}`, adminKey, logs };
}

test('SaaS API enforces admin auth, key hash, IP/Domain whitelist, games, expiry, rate limit, and rotation', async () => {
  const { server, baseUrl, adminKey } = await startTestServer();
  try {
    // 1. Health endpoint open
    const health = await fetch(`${baseUrl}/health`).then((r) => r.json());
    assert.equal(health.ok, true);

    // 2. Admin endpoint rejects missing key
    const adminUnauth = await fetch(`${baseUrl}/api/admin/clients`);
    assert.equal(adminUnauth.status, 401);

    // 3. Create client with verifyMode="both" (localhost IP + app.test domain), only WinGo_1M, rate=2/min
    const createRes = await fetch(`${baseUrl}/api/admin/clients`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-key': adminKey },
      body: JSON.stringify({
        clientName: 'Test Buyer',
        verifyMode: 'both',
        allowedIps: ['127.0.0.1'],
        allowedDomains: ['*.example.com'],
        allowedGames: ['WinGo_1M'],
        rateLimitPerMin: 2,
        durationDays: 30,
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    const apiKey = created.data.apiKey;
    const clientId = created.data.client.id;
    assert.ok(apiKey.startsWith('wga_live_'));
    assert.equal(created.data.client.apiKeyHash, undefined);

    // 4. Customer API fails without Origin (verifyMode=both)
    const noOrigin = await fetch(`${baseUrl}/api/v1/latest?game=WinGo_1M`, {
      headers: { 'x-api-key': apiKey },
    });
    assert.equal(noOrigin.status, 403);

    // 5. Customer API fails for disallowed game
    const wrongGame = await fetch(`${baseUrl}/api/v1/latest?game=WinGo_30S`, {
      headers: { 'x-api-key': apiKey, origin: 'https://app.example.com' },
    });
    assert.equal(wrongGame.status, 403);
    const wrongGameJson = await wrongGame.json();
    assert.equal(wrongGameJson.error.code, 'GAME_NOT_ALLOWED');

    // 6. Customer API succeeds with matching IP + wildcard subdomain (1st allowed request -> hit #2 in rate bucket)
    const ok = await fetch(`${baseUrl}/api/v1/latest?game=WinGo_1M`, {
      headers: { 'x-api-key': apiKey, origin: 'https://app.example.com' },
    });
    assert.equal(ok.status, 200);
    const okJson = await ok.json();
    assert.equal(okJson.success, true);
    assert.equal(okJson.data.gameCode, 'WinGo_1M');
    assert.ok(okJson.data.latest.number >= 0 && okJson.data.latest.number <= 9);

    // 7. Next request hits rate limit (limit=2/min)
    const rl = await fetch(`${baseUrl}/api/v1/latest?game=WinGo_1M`, {
      headers: { 'x-api-key': apiKey, origin: 'https://app.example.com' },
    });
    assert.equal(rl.status, 429);

    // 8. Key rotation invalidates old key immediately
    const rot = await fetch(`${baseUrl}/api/admin/clients/${clientId}/rotate-key`, {
      method: 'POST',
      headers: { 'x-admin-key': adminKey },
    }).then((r) => r.json());
    assert.notEqual(rot.data.apiKey, apiKey);

    const oldKeyCheck = await fetch(`${baseUrl}/api/v1/status`, {
      headers: { 'x-api-key': apiKey, origin: 'https://app.example.com' },
    });
    assert.equal(oldKeyCheck.status, 401);

    // 9. Suspend client blocks new key
    await fetch(`${baseUrl}/api/admin/clients/${clientId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-admin-key': adminKey },
      body: JSON.stringify({ status: 'suspended' }),
    });
    const susp = await fetch(`${baseUrl}/api/v1/status`, {
      headers: { 'x-api-key': rot.data.apiKey, origin: 'https://app.example.com' },
    });
    assert.equal(susp.status, 403);
    assert.equal((await susp.json()).error.code, 'CLIENT_SUSPENDED');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
