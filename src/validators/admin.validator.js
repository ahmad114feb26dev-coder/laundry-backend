import { z } from 'zod';
import { passwordSchema, phoneSchema } from './auth.validator.js';

export const mongoIdParamSchema = z.object({
  id: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid user ID'),
});

export const listUsersQuerySchema = z.object({
  search: z.string().trim().max(100).optional().default(''),
  role: z.enum(['all', 'customer', 'rider', 'admin']).optional().default('all'),
  status: z.enum(['all', 'active', 'inactive']).optional().default('all'),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});

export const createRiderSchema = z.object({
  name: z
    .string({ required_error: 'Rider name is required' })
    .trim()
    .min(2, 'Name must be at least 2 characters')
    .max(80, 'Name must be at most 80 characters'),
  phone: phoneSchema,
  password: passwordSchema,
});

export const updateUserStatusSchema = z.object({
  isActive: z.boolean({ required_error: 'isActive boolean is required' }),
});

export const resetUserPasswordSchema = z.object({
  newPassword: passwordSchema,
});
