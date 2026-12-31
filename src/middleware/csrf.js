import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

function extractOrigin(req) {
  const originHeader = req.headers.origin;
  if (originHeader) {
    return originHeader.trim().replace(/\/+$/, '');
  }

  const refererHeader = req.headers.referer;
  if (refererHeader) {
    try {
      return new URL(refererHeader).origin.replace(/\/+$/, '');
    } catch {
      return null;
    }
  }

  return null;
}

export function csrfOriginCheck(req, _res, next) {
  const requestOrigin = extractOrigin(req);

  if (!requestOrigin || !env.allowedOrigins.includes(requestOrigin)) {
    return next(
      new AppError('Forbidden: invalid or missing request origin', 403, 'CSRF_ORIGIN_MISMATCH')
    );
  }

  return next();
}
