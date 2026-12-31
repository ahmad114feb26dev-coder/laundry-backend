import rateLimit from 'express-rate-limit';

export function createLoginRateLimiter() {
  return rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    limit: 5, // 5 failed attempts per 15 minutes
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        success: false,
        code: 'TOO_MANY_LOGIN_ATTEMPTS',
        message: 'Too many failed login attempts. Please try again after 15 minutes.',
      });
    },
  });
}

export const loginRateLimiter = createLoginRateLimiter();
