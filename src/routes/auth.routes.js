import { Router } from 'express';
import * as authController from '../controllers/auth.controller.js';
import { authenticate } from '../middleware/auth.js';
import { csrfOriginCheck } from '../middleware/csrf.js';
import { createLoginRateLimiter } from '../middleware/rateLimiter.js';
import { validate } from '../middleware/validate.js';
import {
  changePasswordSchema,
  loginSchema,
  registerSchema,
  updateProfileSchema,
} from '../validators/auth.validator.js';

export function createAuthRouter({ enableLoginRateLimit = true } = {}) {
  const router = Router();
  const loginMiddlewares = [];

  if (enableLoginRateLimit) {
    loginMiddlewares.push(createLoginRateLimiter());
  }
  loginMiddlewares.push(validate({ body: loginSchema }));

  router.post('/register', validate({ body: registerSchema }), authController.register);
  router.post('/login', ...loginMiddlewares, authController.login);
  router.post('/refresh', csrfOriginCheck, authController.refresh);
  router.post('/logout', csrfOriginCheck, authController.logout);

  router.get('/me', authenticate, authController.getMe);
  router.patch('/me', authenticate, validate({ body: updateProfileSchema }), authController.updateMe);
  router.patch(
    '/change-password',
    authenticate,
    validate({ body: changePasswordSchema }),
    authController.changePassword
  );

  return router;
}
