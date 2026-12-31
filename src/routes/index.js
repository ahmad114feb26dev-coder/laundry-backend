import { Router } from 'express';
import { env } from '../config/env.js';
import { createAuthRouter } from './auth.routes.js';
import { createAdminRouter } from './admin.routes.js';
import { createPublicServiceRouter } from './service.routes.js';
import { createTimeSlotRouter } from './timeSlot.routes.js';
import { createOrderRouter } from './order.routes.js';
import { createRiderRouter } from './rider.routes.js';

export function createApiRouter({
  enableLoginRateLimit = true,
  enableRiderModule = env.features.riderModuleEnabled,
} = {}) {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.status(200).json({
      success: true,
      message: 'DHA Laundry API is healthy',
      features: {
        riderModuleEnabled: enableRiderModule,
      },
      timestamp: new Date().toISOString(),
    });
  });

  router.use('/auth', createAuthRouter({ enableLoginRateLimit }));
  router.use('/services', createPublicServiceRouter());
  router.use('/time-slots', createTimeSlotRouter());
  router.use('/orders', createOrderRouter());
  router.use('/rider', createRiderRouter({ enableRiderModule }));
  router.use('/admin', createAdminRouter({ enableRiderModule }));

  return router;
}
