import { extractApiKey, hashApiKey } from '../security/apiKey.js';
import {
  checkAccessPolicy,
  extractRequestDomain,
  normalizeIp,
} from '../security/clientChecks.js';
import { resolveInterval } from '../config.js';

/**
 * 5-step SaaS security middleware for customer-facing `/api/v1/*` routes:
 *  1. x-api-key present & valid SHA-256 hash
 *  2. Client active & expiresAt in future
 *  3. IP / Domain whitelist check per client.verifyMode ("ip_only" | "domain_only" | "both" | "either")
 *  4. Per-minute rate limit (Redis in mongo mode, memory in file mode)
 *  5. Requested game is included in client.allowedGames
 */
export function createClientAuthMiddleware(store) {
  return async function clientAuth(req, res, next) {
    const startMs = Date.now();
    const clientIp = normalizeIp(req.ip || req.socket?.remoteAddress || '');
    const requestDomain = extractRequestDomain(req);
    const requestedGameParam = req.query?.game || req.query?.gameCode || req.params?.game || '';
    const resolvedInterval = requestedGameParam ? resolveInterval(requestedGameParam) : null;

    let matchedClient = null;
    let errorReason = null;

    function logAttempt(statusCode, reason = null) {
      const latencyMs = Date.now() - startMs;
      store
        .addUsageLog({
          clientId: matchedClient?.id || null,
          clientName: matchedClient?.clientName || null,
          keyPrefix: matchedClient?.keyPrefix || null,
          endpoint: req.baseUrl + req.path,
          method: req.method,
          game: resolvedInterval?.gameCode || requestedGameParam || null,
          ip: clientIp || null,
          origin: requestDomain || null,
          statusCode,
          latencyMs,
          errorReason: reason,
        })
        .catch(() => {});
    }

    function fail(statusCode, code, message) {
      errorReason = message;
      logAttempt(statusCode, message);
      return res.status(statusCode).json({
        success: false,
        error: { code, message },
      });
    }

    try {
      // STEP 1: API key present & valid
      const rawKey = extractApiKey(req);
      if (!rawKey) {
        return fail(401, 'MISSING_API_KEY', 'Provide your API key via x-api-key header (or Authorization: Bearer)');
      }

      const apiKeyHash = hashApiKey(rawKey);
      matchedClient = await store.findClientByKeyHash(apiKeyHash);
      if (!matchedClient) {
        return fail(401, 'INVALID_API_KEY', 'Invalid API key');
      }

      // STEP 2: Active status & plan expiry
      if (matchedClient.status !== 'active') {
        return fail(403, 'CLIENT_SUSPENDED', 'API client is suspended. Please contact administrator.');
      }

      const expiresMs = matchedClient.expiresAt ? new Date(matchedClient.expiresAt).getTime() : 0;
      if (!expiresMs || expiresMs <= Date.now()) {
        return fail(403, 'PLAN_EXPIRED', `API plan expired at ${matchedClient.expiresAt}`);
      }

      // STEP 3: IP & Domain whitelist verification
      const access = checkAccessPolicy({
        verifyMode: matchedClient.verifyMode,
        clientIp,
        requestDomain,
        allowedIps: matchedClient.allowedIps,
        allowedDomains: matchedClient.allowedDomains,
      });

      if (!access.allowed) {
        return fail(403, 'ACCESS_DENIED', access.reason);
      }

      // STEP 4: Rate limit check
      const rate = await store.checkRateLimit(matchedClient.id, matchedClient.rateLimitPerMin);
      res.setHeader('X-RateLimit-Limit', String(rate.limit));
      res.setHeader('X-RateLimit-Remaining', String(rate.remaining));
      res.setHeader('X-RateLimit-Reset', rate.resetAt);

      if (!rate.allowed) {
        return fail(429, 'RATE_LIMIT_EXCEEDED', `Rate limit exceeded (${rate.limit} req/min). Retry after ${rate.resetAt}`);
      }

      // STEP 5: Game access check (when endpoint targets a specific game)
      if (resolvedInterval) {
        const allowedGames = matchedClient.allowedGames || [];
        if (!allowedGames.includes(resolvedInterval.gameCode) && !allowedGames.includes(resolvedInterval.key)) {
          return fail(403, 'GAME_NOT_ALLOWED', `Your plan does not include access to ${resolvedInterval.gameCode}`);
        }
      }

      // Attach client context & rate info for route handlers
      req.apiClient = {
        id: matchedClient.id,
        clientName: matchedClient.clientName,
        keyPrefix: matchedClient.keyPrefix,
        verifyMode: matchedClient.verifyMode,
        allowedGames: matchedClient.allowedGames,
        expiresAt: matchedClient.expiresAt,
        rateLimitPerMin: matchedClient.rateLimitPerMin,
        usageCount: (matchedClient.usageCount || 0) + 1,
      };
      req.clientIp = clientIp;
      req.requestDomain = requestDomain;
      req.rateLimitInfo = rate;

      // Record hit & response log asynchronously
      store.recordClientHit(matchedClient.id, { ip: clientIp, origin: requestDomain }).catch(() => {});
      res.on('finish', () => {
        if (!errorReason) {
          logAttempt(res.statusCode, res.statusCode >= 400 ? `HTTP ${res.statusCode}` : null);
        }
      });

      return next();
    } catch (err) {
      console.error('[clientAuth] Unexpected error:', err.message);
      return fail(500, 'AUTH_ERROR', 'Internal authentication error');
    }
  };
}
