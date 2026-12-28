import express from 'express';
import { ALL_INTERVALS, VALID_GAME_CODES, resolveInterval } from '../config.js';
import { createClientAuthMiddleware } from '../middleware/clientAuth.js';

function formatResult(r) {
  if (!r) return null;
  return {
    issueNumber: r.issue,
    number: r.number,
    size: r.size,
    color: r.color,
    premium: r.premium ?? null,
    gameCode: r.gameCode || null,
    interval: r.interval || null,
    proof: r.proof || undefined,
    drawEndTime: r.drawEndTime || null,
    timestamp: r.scrapedAt || null,
  };
}

export function createV1Router(store, collector) {
  const router = express.Router();
  const clientAuth = createClientAuthMiddleware(store);

  router.use(clientAuth);

  // GET /api/v1/games — games enabled for this client
  router.get('/games', (req, res) => {
    const allowed = new Set(req.apiClient.allowedGames || []);
    const games = ALL_INTERVALS.filter(
      (i) => allowed.has(i.gameCode) || allowed.has(i.key)
    ).map((i) => ({
      gameCode: i.gameCode,
      interval: i.key,
      label: i.label,
      seconds: i.seconds,
    }));

    res.json({ success: true, data: { games } });
  });

  // GET /api/v1/latest?game=WinGo_1M (also accepts 30s, 1min, 3min, 5min)
  router.get('/latest', async (req, res, next) => {
    try {
      const rawGame = req.query.game || req.query.gameCode || '';
      const interval = resolveInterval(rawGame);
      if (!interval) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'INVALID_GAME',
            message: `Query param "game" is required. Valid values: ${VALID_GAME_CODES.join(', ')} (or 30s, 1min, 3min, 5min)`,
          },
        });
      }

      const info = await store.getLatestDraw(interval);
      res.setHeader('cache-control', 'no-store');
      return res.json({
        success: true,
        data: {
          gameCode: interval.gameCode,
          interval: interval.key,
          label: interval.label,
          serverTime: Date.now(),
          updatedAt: info.updatedAt,
          current: info.current || null,
          latest: formatResult(info.latest),
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/v1/history?game=WinGo_1M&limit=20
  router.get('/history', async (req, res, next) => {
    try {
      const rawGame = req.query.game || req.query.gameCode || '';
      const interval = resolveInterval(rawGame);
      if (!interval) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'INVALID_GAME',
            message: `Query param "game" is required. Valid values: ${VALID_GAME_CODES.join(', ')} (or 30s, 1min, 3min, 5min)`,
          },
        });
      }

      const rawLimit = Number.parseInt(String(req.query.limit || '20'), 10);
      const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 20;

      const [latestInfo, rows] = await Promise.all([
        store.getLatestDraw(interval),
        store.getDrawHistory(interval, limit),
      ]);

      res.setHeader('cache-control', 'no-store');
      return res.json({
        success: true,
        data: {
          gameCode: interval.gameCode,
          interval: interval.key,
          count: rows.length,
          updatedAt: latestInfo.updatedAt,
          results: rows.map(formatResult),
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/v1/status — server health + client quota/expiry info
  router.get('/status', (req, res) => {
    const worker = collector.getStatus();
    const expiresMs = new Date(req.apiClient.expiresAt).getTime();
    const daysRemaining = Math.max(0, Math.ceil((expiresMs - Date.now()) / (24 * 60 * 60 * 1000)));

    res.json({
      success: true,
      data: {
        server: {
          status: 'ok',
          serverTime: new Date().toISOString(),
          dataSource: worker.sourceMode,
          workerIntervals: worker.intervals,
        },
        client: {
          clientName: req.apiClient.clientName,
          keyPrefix: req.apiClient.keyPrefix,
          verifyMode: req.apiClient.verifyMode,
          allowedGames: req.apiClient.allowedGames,
          expiresAt: req.apiClient.expiresAt,
          daysRemaining,
          usageCount: req.apiClient.usageCount,
          detectedIp: req.clientIp || null,
          detectedDomain: req.requestDomain || null,
        },
        rateLimit: req.rateLimitInfo,
      },
    });
  });

  return router;
}
