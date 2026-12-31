import { Router } from 'express';
import * as orderController from '../controllers/order.controller.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { USER_ROLES } from '../models/User.js';
import {
  createOrderSchema,
  listMyOrdersQuerySchema,
  orderIdParamSchema,
} from '../validators/order.validator.js';

export function createOrderRouter() {
  const router = Router();

  // Strictly customer-only order endpoints
  router.use(authenticate, authorize(USER_ROLES.CUSTOMER));

  router.post('/', validate({ body: createOrderSchema }), orderController.createOrder);
  router.get('/my', validate({ query: listMyOrdersQuerySchema }), orderController.getMyOrders);
  router.get('/:id', validate({ params: orderIdParamSchema }), orderController.getOrderById);
  router.patch('/:id/cancel', validate({ params: orderIdParamSchema }), orderController.cancelOrder);

  return router;
}
