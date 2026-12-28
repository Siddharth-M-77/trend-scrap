import express from 'express';
import { VALID_GAME_CODES, resolveInterval } from '../config.js';
import { generateApiKey } from '../security/apiKey.js';
import {
  VALID_VERIFY_MODES,
  normalizeDomain,
  normalizeIp,
  normalizeStringList,
} from '../security/clientChecks.js';
import { createAdminAuthMiddleware } from '../middleware/adminAuth.js';

function normalizeAllowedGames(input) {
  if (!input || (Array.isArray(input) && input.length === 0)) return [...VALID_GAME_CODES];
  const rawList = Array.isArray(input) ? input : String(input).split(',');
  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    const resolved = resolveInterval(item);
    if (resolved && !seen.has(resolved.gameCode)) {
      seen.add(resolved.gameCode);
      out.push(resolved.gameCode);
    }
  }
  return out.length > 0 ? out : [...VALID_GAME_CODES];
}

function validateWhitelistPolicy(verifyMode, allowedIps, allowedDomains) {
  if (!VALID_VERIFY_MODES.includes(verifyMode)) {
    return `Invalid verifyMode "${verifyMode}". Use one of: ${VALID_VERIFY_MODES.join(', ')}`;
  }
  if ((verifyMode === 'ip_only' || verifyMode === 'both') && allowedIps.length === 0) {
    return `verifyMode="${verifyMode}" requires at least one entry in allowedIps`;
  }
  if ((verifyMode === 'domain_only' || verifyMode === 'both') && allowedDomains.length === 0) {
    return `verifyMode="${verifyMode}" requires at least one entry in allowedDomains`;
  }
  if (verifyMode === 'either' && allowedIps.length === 0 && allowedDomains.length === 0) {
    return 'verifyMode="either" requires at least one allowedIp or allowedDomain';
  }
  return null;
}

export function createAdminRouter(store, collector, adminKey) {
  const router = express.Router();
  router.use(createAdminAuthMiddleware(adminKey));

  // Verify admin key from UI login screen
  router.get('/whoami', (_req, res) => {
    res.json({ success: true, data: { role: 'admin', storageMode: store.mode } });
  });

  router.get('/overview', async (_req, res, next) => {
    try {
      const [stats, worker] = await Promise.all([
        store.getOverviewStats(),
        Promise.resolve(collector.getStatus()),
      ]);
      res.json({ success: true, data: { ...stats, worker } });
    } catch (err) {
      next(err);
    }
  });

  router.get('/worker-status', (_req, res) => {
    res.json({ success: true, data: collector.getStatus() });
  });

  router.get('/clients', async (_req, res, next) => {
    try {
      const clients = await store.listClients();
      res.json({ success: true, data: { clients } });
    } catch (err) {
      next(err);
    }
  });

  router.get('/clients/:id', async (req, res, next) => {
    try {
      const client = await store.findClientById(req.params.id);
      if (!client) {
        return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Client not found' } });
      }
      return res.json({ success: true, data: { client } });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/admin/clients — returns raw `apiKey` ONLY ONCE on creation
  router.post('/clients', async (req, res, next) => {
    try {
      const clientName = String(req.body?.clientName || '').trim();
      if (!clientName) {
        return res.status(400).json({
          success: false,
          error: { code: 'VALIDATION_ERROR', message: 'clientName is required' },
        });
      }

      const verifyMode = String(req.body?.verifyMode || 'ip_only').trim();
      const allowedIps = normalizeStringList(req.body?.allowedIps, normalizeIp);
      const allowedDomains = normalizeStringList(req.body?.allowedDomains, normalizeDomain);
      const policyErr = validateWhitelistPolicy(verifyMode, allowedIps, allowedDomains);
      if (policyErr) {
        return res.status(400).json({
          success: false,
          error: { code: 'VALIDATION_ERROR', message: policyErr },
        });
      }

      const allowedGames = normalizeAllowedGames(req.body?.allowedGames);
      const durationDays = Number(req.body?.durationDays || 30);
      const expiresAt = req.body?.expiresAt
        ? new Date(req.body.expiresAt)
        : new Date(Date.now() + Math.max(1, durationDays) * 24 * 60 * 60 * 1000);
      if (Number.isNaN(expiresAt.getTime())) {
        return res.status(400).json({
          success: false,
          error: { code: 'VALIDATION_ERROR', message: 'Invalid expiresAt date' },
        });
      }

      const rateLimitPerMin = Math.min(Math.max(Number(req.body?.rateLimitPerMin) || 60, 1), 10000);
      const { apiKey, apiKeyHash, keyPrefix } = generateApiKey();

      const client = await store.createClient({
        clientName,
        apiKeyHash,
        keyPrefix,
        status: req.body?.status === 'suspended' ? 'suspended' : 'active',
        verifyMode,
        allowedIps,
        allowedDomains,
        allowedGames,
        expiresAt,
        rateLimitPerMin,
        notes: String(req.body?.notes || '').trim(),
      });

      return res.status(201).json({
        success: true,
        message: 'Client created. Copy the apiKey now — it will not be shown again.',
        data: { client, apiKey },
      });
    } catch (err) {
      return next(err);
    }
  });

  router.patch('/clients/:id', async (req, res, next) => {
    try {
      const existing = await store.findClientById(req.params.id);
      if (!existing) {
        return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Client not found' } });
      }

      const verifyMode = req.body?.verifyMode !== undefined ? String(req.body.verifyMode).trim() : existing.verifyMode;
      const allowedIps =
        req.body?.allowedIps !== undefined
          ? normalizeStringList(req.body.allowedIps, normalizeIp)
          : existing.allowedIps;
      const allowedDomains =
        req.body?.allowedDomains !== undefined
          ? normalizeStringList(req.body.allowedDomains, normalizeDomain)
          : existing.allowedDomains;

      const policyErr = validateWhitelistPolicy(verifyMode, allowedIps, allowedDomains);
      if (policyErr) {
        return res.status(400).json({
          success: false,
          error: { code: 'VALIDATION_ERROR', message: policyErr },
        });
      }

      const patch = { verifyMode, allowedIps, allowedDomains };
      if (req.body?.clientName !== undefined) patch.clientName = String(req.body.clientName).trim();
      if (req.body?.status === 'active' || req.body?.status === 'suspended') patch.status = req.body.status;
      if (req.body?.allowedGames !== undefined) patch.allowedGames = normalizeAllowedGames(req.body.allowedGames);
      if (req.body?.rateLimitPerMin !== undefined) {
        patch.rateLimitPerMin = Math.min(Math.max(Number(req.body.rateLimitPerMin) || 60, 1), 10000);
      }
      if (req.body?.expiresAt !== undefined) {
        const dt = new Date(req.body.expiresAt);
        if (Number.isNaN(dt.getTime())) {
          return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid expiresAt' } });
        }
        patch.expiresAt = dt.toISOString();
      }
      if (req.body?.notes !== undefined) patch.notes = String(req.body.notes).trim();

      const updated = await store.updateClient(req.params.id, patch);
      return res.json({ success: true, data: { client: updated } });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/admin/clients/:id/rotate-key — invalidates old key, returns new raw key ONCE
  router.post('/clients/:id/rotate-key', async (req, res, next) => {
    try {
      const existing = await store.findClientById(req.params.id);
      if (!existing) {
        return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Client not found' } });
      }
      const { apiKey, apiKeyHash, keyPrefix } = generateApiKey();
      const updated = await store.updateClient(req.params.id, { apiKeyHash, keyPrefix });
      return res.json({
        success: true,
        message: 'API key rotated. Copy the new apiKey now — the old key is immediately invalid.',
        data: { client: updated, apiKey },
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/admin/clients/:id/extend — extend expiry by N days
  router.post('/clients/:id/extend', async (req, res, next) => {
    try {
      const existing = await store.findClientById(req.params.id);
      if (!existing) {
        return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Client not found' } });
      }
      const days = Math.max(1, Number(req.body?.days || 30));
      const baseMs = Math.max(Date.now(), new Date(existing.expiresAt).getTime());
      const nextExpiry = new Date(baseMs + days * 24 * 60 * 60 * 1000).toISOString();
      const updated = await store.updateClient(req.params.id, { expiresAt: nextExpiry, status: 'active' });
      return res.json({ success: true, data: { client: updated } });
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/clients/:id', async (req, res, next) => {
    try {
      const removed = await store.deleteClient(req.params.id);
      if (!removed) {
        return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Client not found' } });
      }
      return res.json({ success: true, message: 'Client deleted' });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/logs', async (req, res, next) => {
    try {
      const limit = Number.parseInt(String(req.query.limit || '100'), 10);
      const clientId = String(req.query.clientId || '').trim();
      const statusCode = req.query.statusCode ? Number.parseInt(String(req.query.statusCode), 10) : null;
      const logs = await store.getUsageLogs({ limit, clientId, statusCode });
      res.json({ success: true, data: { logs } });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
