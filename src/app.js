import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { connectDatabase } from './config/db.js';
import { createApiRouter } from './routes/index.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { AppError } from './utils/AppError.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPLOADS_DIR = process.env.VERCEL
  ? '/tmp/uploads'
  : path.resolve(__dirname, '../uploads');

export function createApp({
  enableLoginRateLimit = true,
  enableRiderModule = env.features.riderModuleEnabled,
} = {}) {
  const app = express();

  if (env.isProduction) {
    app.set('trust proxy', 1);
  }

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          return callback(null, true);
        }
        const normalized = origin.trim().replace(/\/+$/, '');
        if (env.allowedOrigins.includes(normalized)) {
          return callback(null, true);
        }
        return callback(new AppError('Origin not allowed by CORS', 403, 'CORS_FORBIDDEN'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
    })
  );

  app.use(
    '/api/uploads',
    express.static(UPLOADS_DIR, {
      fallthrough: false,
      maxAge: '7d',
      index: false,
    })
  );

  app.use((req, res, next) => {
    if (req.path === '/api/admin/services/upload-image') {
      return next();
    }
    return express.json({ limit: '100kb' })(req, res, next);
  });
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  app.use(cookieParser());

  app.get('/', (_req, res) => {
    res.status(200).json({
      success: true,
      message: 'DHA Laundry API is running',
      health: '/api/health',
    });
  });

  app.use('/api', async (req, _res, next) => {
    if (req.path === '/health' || env.isTest) {
      return next();
    }
    try {
      await connectDatabase();
      return next();
    } catch (error) {
      return next(error);
    }
  });

  app.use('/api', createApiRouter({ enableLoginRateLimit, enableRiderModule }));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
