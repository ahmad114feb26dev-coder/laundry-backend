import { Router } from 'express';
import * as riderController from '../controllers/rider.controller.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { USER_ROLES } from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import {
  riderDeliverOrderSchema,
  riderFailedAttemptSchema,
  riderOrderIdParamSchema,
  riderTasksQuerySchema,
} from '../validators/rider.validator.js';

export function createRiderModuleGuard(enabled) {
  return (_req, _res, next) => {
    if (!enabled) {
      return next(
        new AppError('Rider module is currently disabled', 404, 'RIDER_MODULE_DISABLED')
      );
    }
    return next();
  };
}

export function createRiderRouter({ enableRiderModule = true } = {}) {
  const router = Router();

  router.use(createRiderModuleGuard(enableRiderModule));
  router.use(authenticate, authorize(USER_ROLES.RIDER));

  router.get('/tasks', validate({ query: riderTasksQuerySchema }), riderController.getMyTasks);
  router.patch(
    '/orders/:id/picked-up',
    validate({ params: riderOrderIdParamSchema }),
    riderController.markPickedUp
  );
  router.patch(
    '/orders/:id/start-delivery',
    validate({ params: riderOrderIdParamSchema }),
    riderController.startDelivery
  );
  router.patch(
    '/orders/:id/delivered',
    validate({ params: riderOrderIdParamSchema, body: riderDeliverOrderSchema }),
    riderController.markDelivered
  );
  router.patch(
    '/orders/:id/failed',
    validate({ params: riderOrderIdParamSchema, body: riderFailedAttemptSchema }),
    riderController.reportFailedAttempt
  );

  return router;
}
