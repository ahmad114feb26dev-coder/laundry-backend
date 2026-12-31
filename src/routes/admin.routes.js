import express, { Router } from 'express';
import * as adminController from '../controllers/admin.controller.js';
import * as serviceController from '../controllers/service.controller.js';
import * as adminOrderController from '../controllers/adminOrder.controller.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { USER_ROLES } from '../models/User.js';
import {
  createRiderSchema,
  listUsersQuerySchema,
  mongoIdParamSchema,
  resetUserPasswordSchema,
  updateUserStatusSchema,
} from '../validators/admin.validator.js';
import {
  adminListServicesQuerySchema,
  createServiceSchema,
  serviceIdParamSchema,
  updateServiceSchema,
  updateServiceStatusSchema,
  uploadServiceImageSchema,
} from '../validators/service.validator.js';
import {
  adminAssignRiderSchema,
  adminEditOrderBillSchema,
  adminListOrdersQuerySchema,
  adminOrderIdParamSchema,
  adminRiderCashSummaryQuerySchema,
  adminUpdateOrderPaymentSchema,
  adminUpdateOrderStatusSchema,
} from '../validators/adminOrder.validator.js';
import { createRiderModuleGuard } from './rider.routes.js';

export function createAdminRouter({ enableRiderModule = true } = {}) {
  const router = Router();
  const riderModuleGuard = createRiderModuleGuard(enableRiderModule);

  // Strictly enforce authentication + admin role on the backend for all admin APIs
  router.use(authenticate, authorize(USER_ROLES.ADMIN));

  // User Management (Phase 1)
  router.get('/users', validate({ query: listUsersQuerySchema }), adminController.getUsers);
  router.post('/riders', validate({ body: createRiderSchema }), adminController.createRider);
  router.patch(
    '/users/:id/status',
    validate({ params: mongoIdParamSchema, body: updateUserStatusSchema }),
    adminController.updateUserStatus
  );
  router.patch(
    '/users/:id/password',
    validate({ params: mongoIdParamSchema, body: resetUserPasswordSchema }),
    adminController.resetUserPassword
  );

  // Services & Rate List Management (Phase 2)
  router.post(
    '/services/upload-image',
    express.json({ limit: '6mb' }),
    validate({ body: uploadServiceImageSchema }),
    serviceController.uploadServiceImage
  );
  router.get(
    '/services',
    validate({ query: adminListServicesQuerySchema }),
    serviceController.getAdminServices
  );
  router.post(
    '/services',
    validate({ body: createServiceSchema }),
    serviceController.createService
  );
  router.put(
    '/services/:id',
    validate({ params: serviceIdParamSchema, body: updateServiceSchema }),
    serviceController.updateService
  );
  router.patch(
    '/services/:id/status',
    validate({ params: serviceIdParamSchema, body: updateServiceStatusSchema }),
    serviceController.updateServiceStatus
  );
  router.delete(
    '/services/:id',
    validate({ params: serviceIdParamSchema }),
    serviceController.deleteService
  );

  // Order Management (Phase 4 & Phase 6)
  router.get('/orders/stats', adminOrderController.getOrderStats);
  router.get(
    '/orders/rider-cash-summary',
    riderModuleGuard,
    validate({ query: adminRiderCashSummaryQuerySchema }),
    adminOrderController.getRiderCashSummary
  );
  router.get(
    '/orders',
    validate({ query: adminListOrdersQuerySchema }),
    adminOrderController.getOrders
  );
  router.get(
    '/orders/:id',
    validate({ params: adminOrderIdParamSchema }),
    adminOrderController.getOrderById
  );
  router.put(
    '/orders/:id/status',
    validate({ params: adminOrderIdParamSchema, body: adminUpdateOrderStatusSchema }),
    adminOrderController.updateOrderStatus
  );
  router.put(
    '/orders/:id/bill',
    validate({ params: adminOrderIdParamSchema, body: adminEditOrderBillSchema }),
    adminOrderController.editOrderBill
  );
  router.patch(
    '/orders/:id/payment',
    validate({ params: adminOrderIdParamSchema, body: adminUpdateOrderPaymentSchema }),
    adminOrderController.updateOrderPayment
  );
  router.put(
    '/orders/:id/assign-rider',
    riderModuleGuard,
    validate({ params: adminOrderIdParamSchema, body: adminAssignRiderSchema }),
    adminOrderController.assignRider
  );

  return router;
}
