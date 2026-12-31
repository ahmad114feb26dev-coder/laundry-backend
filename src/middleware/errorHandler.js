import { ZodError } from 'zod';
import { AppError } from '../utils/AppError.js';
import { env } from '../config/env.js';

export function notFoundHandler(_req, _res, next) {
  next(new AppError('API endpoint not found', 404, 'NOT_FOUND'));
}

export function errorHandler(err, _req, res, _next) {
  let statusCode = err.statusCode || 500;
  let message = err.message || 'Internal server error';
  let code = err.code || 'INTERNAL_ERROR';
  let errors = err.errors || null;

  if (err instanceof ZodError) {
    statusCode = 400;
    code = 'VALIDATION_ERROR';
    message = 'Validation failed';
    errors = err.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
  } else if (err?.code === 11000) {
    statusCode = 409;
    code = 'DUPLICATE_RESOURCE';
    const duplicatedFields = Object.keys(err.keyPattern || err.keyValue || {});
    if (duplicatedFields.includes('phone')) {
      message = 'An account with this phone number already exists';
    } else if (duplicatedFields.includes('itemName')) {
      message = 'A service with this item name, service type, and category already exists';
    } else {
      message = `Duplicate value for ${duplicatedFields[0] || 'field'}`;
    }
  } else if (err?.name === 'ValidationError') {
    statusCode = 400;
    code = 'VALIDATION_ERROR';
    message = 'Validation failed';
    errors = Object.values(err.errors).map((e) => ({
      path: e.path,
      message: e.message,
    }));
  } else if (err?.name === 'CastError') {
    statusCode = 400;
    code = 'INVALID_ID';
    message = `Invalid ${err.path || 'identifier'}`;
  } else if (err?.name === 'JsonWebTokenError' || err?.name === 'TokenExpiredError') {
    statusCode = 401;
    code = 'INVALID_TOKEN';
    message = 'Invalid or expired authentication token';
  }

  if (statusCode >= 500 && !env.isTest) {
    console.error('[Server Error]', err);
  }

  const payload = {
    success: false,
    message: statusCode >= 500 && env.isProduction ? 'Internal server error' : message,
    code,
  };

  if (errors) {
    payload.errors = errors;
  }

  res.status(statusCode).json(payload);
}
