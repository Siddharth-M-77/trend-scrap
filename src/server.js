import crypto from 'node:crypto';
import {
  ADMIN_API_KEY,
  API_PORT,
  AUTO_POLL,
  DATA_SOURCE,
  NODE_ENV,
  STORAGE_MODE,
} from './config.js';
import { createStore } from './store/index.js';
import { createCollector } from './sources/collector.js';
import { createApp } from './app.js';

function resolveAdminKey() {
  if (ADMIN_API_KEY) return ADMIN_API_KEY;
  if (NODE_ENV === 'production') {
    throw new Error('ADMIN_API_KEY is required when NODE_ENV=production');
  }
  const generated = `wga_admin_${crypto.randomBytes(16).toString('hex')}`;
  console.warn('\n================================================================');
  console.warn('[auth] ADMIN_API_KEY is not set in .env.');
  console.warn(`[auth] Generated temporary dev admin key: ${generated}`);
  console.warn('[auth] Set ADMIN_API_KEY in .env so your admin key stays fixed.');
  console.warn('================================================================\n');
  return generated;
}

async function start() {
  const adminKey = resolveAdminKey();
  const store = createStore(STORAGE_MODE);
  await store.init();

  const collector = createCollector(store, { sourceMode: DATA_SOURCE });
  if (AUTO_POLL) {
    collector.start();
  }

  const app = createApp({ store, collector, adminKey });
  const server = app.listen(API_PORT, '0.0.0.0', () => {
    console.log(`[server] WinGo Data API SaaS running at http://localhost:${API_PORT}`);
    console.log(`[server] Live Dashboard : http://localhost:${API_PORT}/`);
    console.log(`[server] Admin Panel    : http://localhost:${API_PORT}/admin`);
    console.log(`[server] API Docs       : http://localhost:${API_PORT}/docs`);
    console.log(`[server] Customer API   : http://localhost:${API_PORT}/api/v1/latest?game=WinGo_1M`);
    console.log(`[server] Mode           : STORAGE_MODE=${store.mode} | DATA_SOURCE=${DATA_SOURCE}`);
  });

  async function shutdown(signal) {
    console.log(`\n[server] ${signal} received, shutting down gracefully...`);
    collector.stop();
    server.close(async () => {
      await store.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 8000).unref();
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch((err) => {
  console.error('[server] Fatal startup error:', err.message);
  process.exit(1);
});
