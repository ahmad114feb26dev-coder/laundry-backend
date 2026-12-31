import { Router } from 'express';
import * as serviceController from '../controllers/service.controller.js';
import { validate } from '../middleware/validate.js';
import { publicListServicesQuerySchema } from '../validators/service.validator.js';

export function createPublicServiceRouter() {
  const router = Router();

  router.get(
    '/',
    validate({ query: publicListServicesQuerySchema }),
    serviceController.getPublicServices
  );

  return router;
}
