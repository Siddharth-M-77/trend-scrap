import express from 'express';
import {
  ALL_INTERVALS,
  ENABLE_PUBLIC_DASHBOARD_API,
  resolveInterval,
} from '../config.js';

export function createPublicRouter(store, collector) {
  const router = express.Router();

  router.get('/health', (_req, res) => {
    const worker = collector.getStatus();
    const anyStale = Object.values(worker.intervals).some((i) => i.stale);
    res.json({
      ok: true,
      service: 'wingo-data-api-saas',
      storageMode: store.mode,
      dataSource: worker.sourceMode,
      stale: anyStale,
      timestamp: new Date().toISOString(),
      endpoints: {
        dashboard: '/',
        adminPanel: '/admin',
        docs: '/docs',
        customerApi: [
          '/api/v1/latest?game=WinGo_1M',
          '/api/v1/history?game=WinGo_1M&limit=20',
          '/api/v1/status',
          '/api/v1/games',
        ],
      },
    });
  });

  if (ENABLE_PUBLIC_DASHBOARD_API) {
    router.get('/api/wingo/all', async (req, res, next) => {
      try {
        const limitParam = Number.parseInt(String(req.query.limit || '10'), 10);
        const limit = Number.isInteger(limitParam) && limitParam > 0 ? Math.min(limitParam, 100) : 10;
        const snapshot = await store.getAllIntervalsSnapshot(limit);
        const worker = collector.getStatus();
        for (const item of ALL_INTERVALS) {
          if (snapshot.intervals[item.key]) {
            snapshot.intervals[item.key].stale = worker.intervals[item.key]?.stale || false;
            snapshot.intervals[item.key].lastError = worker.intervals[item.key]?.lastError || null;
          }
        }
        res.setHeader('cache-control', 'no-store');
        res.json({ ...snapshot, dataSource: worker.sourceMode, storageMode: store.mode });
      } catch (err) {
        next(err);
      }
    });

    router.get('/api/wingo/latest', async (_req, res, next) => {
      try {
        const snapshot = await store.getAllIntervalsSnapshot(1);
        res.setHeader('cache-control', 'no-store');
        res.json({
          updatedAt: snapshot.updatedAt,
          intervals: Object.fromEntries(
            Object.entries(snapshot.intervals).map(([k, v]) => [
              k,
              { updatedAt: v.updatedAt, count: v.count, latest: v.latest },
            ])
          ),
        });
      } catch (err) {
        next(err);
      }
    });

    router.get('/api/wingo/:interval', async (req, res, next) => {
      try {
        const interval = resolveInterval(req.params.interval);
        if (!interval) {
          return res.status(400).json({
            error: `Invalid interval "${req.params.interval}"`,
            validIntervals: ALL_INTERVALS.map((i) => i.key),
          });
        }
        const limitParam = Number.parseInt(String(req.query.limit || '50'), 10);
        const limit = Number.isInteger(limitParam) && limitParam > 0 ? Math.min(limitParam, 500) : 50;
        const latest = await store.getLatestDraw(interval);
        const results = await store.getDrawHistory(interval, limit);
        res.setHeader('cache-control', 'no-store');
        return res.json({ ...latest, results });
      } catch (err) {
        return next(err);
      }
    });
  }

  return router;
}
