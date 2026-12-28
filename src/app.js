import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { PUBLIC_DIR, TRUST_PROXY } from './config.js';
import { createPublicRouter } from './routes/publicRoutes.js';
import { createV1Router } from './routes/v1Routes.js';
import { createAdminRouter } from './routes/adminRoutes.js';

export function createApp({ store, collector, adminKey }) {
  const app = express();

  app.set('trust proxy', TRUST_PROXY);
  app.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: false, // Allows inline scripts/styles on local / , /admin , /docs pages
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  // Reflect Origin for browser CORS preflight — real domain locking happens in clientAuth middleware!
  app.use(
    cors({
      origin: true,
      credentials: false,
      allowedHeaders: ['Content-Type', 'Authorization', 'x-api-key', 'x-admin-key'],
      exposedHeaders: ['X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset'],
    })
  );

  app.use(express.json({ limit: '1mb' }));

  // Clean web UI pages
  app.get('/', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));
  app.get('/admin', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'admin.html')));
  app.get('/docs', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'docs.html')));

  // Routes
  app.use('/', createPublicRouter(store, collector));
  app.use('/api/v1', createV1Router(store, collector));
  app.use('/api/admin', createAdminRouter(store, collector, adminKey));

  // 404 handler
  app.use((req, res) => {
    res.status(404).json({
      success: false,
      error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` },
    });
  });

  // Error handler
  app.use((err, _req, res, _next) => {
    console.error('[express] Unhandled error:', err.message);
    res.status(500).json({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    });
  });

  return app;
}
