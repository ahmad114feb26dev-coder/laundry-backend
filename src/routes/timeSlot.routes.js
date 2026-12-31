import { Router } from 'express';
import * as orderController from '../controllers/order.controller.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { USER_ROLES } from '../models/User.js';
import { timeSlotsQuerySchema } from '../validators/order.validator.js';

export function createTimeSlotRouter() {
  const router = Router();

  router.use(authenticate, authorize(USER_ROLES.CUSTOMER));

  router.get('/', validate({ query: timeSlotsQuerySchema }), orderController.getTimeSlots);

  return router;
}
