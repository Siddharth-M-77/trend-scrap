import { timingSafeEqualStr } from '../security/apiKey.js';

export function createAdminAuthMiddleware(adminKey) {
  return function adminAuth(req, res, next) {
    const headerKey = req.get('x-admin-key');
    const auth = req.get('authorization');
    const bearer = auth && /^bearer\s+/i.test(auth) ? auth.replace(/^bearer\s+/i, '').trim() : '';
    const supplied = (headerKey || bearer || '').trim();

    if (!supplied) {
      return res.status(401).json({
        success: false,
        error: { code: 'MISSING_ADMIN_KEY', message: 'Provide x-admin-key header' },
      });
    }

    if (!timingSafeEqualStr(supplied, adminKey)) {
      return res.status(403).json({
        success: false,
        error: { code: 'INVALID_ADMIN_KEY', message: 'Invalid admin key' },
      });
    }

    return next();
  };
}
