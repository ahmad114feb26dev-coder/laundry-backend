import { z } from 'zod';
import { SERVICE_CATEGORIES, SERVICE_TYPES } from '../models/Service.js';

const serviceTypeEnum = z.enum(SERVICE_TYPES, {
  errorMap: () => ({
    message: `Service type must be one of: ${SERVICE_TYPES.join(', ')}`,
  }),
});

const categoryEnum = z.enum(SERVICE_CATEGORIES, {
  errorMap: () => ({
    message: `Category must be one of: ${SERVICE_CATEGORIES.join(', ')}`,
  }),
});

const itemNameSchema = z
  .string({ required_error: 'Item name is required' })
  .trim()
  .transform((val) => val.replace(/\s+/g, ' '))
  .refine((val) => val.length >= 2, 'Item name must be at least 2 characters')
  .refine((val) => val.length <= 80, 'Item name must be at most 80 characters');

const pricePerPieceSchema = z
  .number({
    required_error: 'Price per piece is required',
    invalid_type_error: 'Price per piece must be a whole number in PKR',
  })
  .finite('Price per piece must be a valid number')
  .int('Price per piece must be a whole PKR amount (no decimals)')
  .min(1, 'Price per piece must be at least Rs. 1')
  .max(100000, 'Price per piece cannot exceed Rs. 100,000');

const imageUrlSchema = z
  .string()
  .trim()
  .max(500, 'Image URL must be at most 500 characters')
  .refine((val) => {
    if (!val) return true;
    if (val.includes('..')) return false;
    if (val.startsWith('/api/uploads/') || val.startsWith('/images/')) return true;
    try {
      const parsed = new URL(val);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  }, 'Enter a valid image URL (http/https) or upload an image file')
  .optional()
  .default('');

export const uploadServiceImageSchema = z.object({
  imageData: z
    .string({ required_error: 'Image file data is required' })
    .min(20, 'Invalid image data')
    .max(5 * 1024 * 1024, 'Image payload is too large (max 3 MB file)'),
});

export const serviceIdParamSchema = z.object({
  id: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid service ID'),
});

// Unknown fields (e.g. isDeleted, createdBy, updatedBy) are stripped by Zod
export const createServiceSchema = z.object({
  itemName: itemNameSchema,
  serviceType: serviceTypeEnum,
  category: categoryEnum,
  pricePerPiece: pricePerPieceSchema,
  imageUrl: imageUrlSchema,
  isActive: z.boolean().optional().default(true),
});

export const updateServiceSchema = z.object({
  itemName: itemNameSchema,
  serviceType: serviceTypeEnum,
  category: categoryEnum,
  pricePerPiece: pricePerPieceSchema,
  imageUrl: imageUrlSchema.optional(),
  isActive: z.boolean().optional(),
});

export const updateServiceStatusSchema = z.object({
  isActive: z.boolean({ required_error: 'isActive boolean is required' }),
});

export const publicListServicesQuerySchema = z.object({
  search: z.string().trim().max(100).optional().default(''),
  serviceType: z.enum(['all', ...SERVICE_TYPES]).optional().default('all'),
  category: z.enum(['all', ...SERVICE_CATEGORIES]).optional().default('all'),
});

export const adminListServicesQuerySchema = z.object({
  search: z.string().trim().max(100).optional().default(''),
  serviceType: z.enum(['all', ...SERVICE_TYPES]).optional().default('all'),
  category: z.enum(['all', ...SERVICE_CATEGORIES]).optional().default('all'),
  status: z.enum(['all', 'active', 'inactive']).optional().default('all'),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});
