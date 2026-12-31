import { z } from 'zod';
import { ORDER_STATUSES, PAYMENT_STATUSES } from '../models/Order.js';

const mongoIdRegex = /^[0-9a-fA-F]{24}$/;
const dateStringRegex = /^\d{4}-\d{2}-\d{2}$/;

export const adminOrderIdParamSchema = z.object({
  id: z.string().regex(mongoIdRegex, 'Invalid order ID'),
});

export const adminListOrdersQuerySchema = z.object({
  tab: z
    .enum(['all', 'pending', 'in_progress', 'ready', 'delivered', 'cancelled'])
    .optional(),
  status: z.string().trim().max(120).optional().default('all'),
  assignment: z.enum(['all', 'unassigned', 'assigned']).optional().default('all'),
  search: z.string().trim().max(100).optional().default(''),
  dateFrom: z
    .string()
    .trim()
    .optional()
    .refine((val) => !val || dateStringRegex.test(val), 'dateFrom must be YYYY-MM-DD'),
  dateTo: z
    .string()
    .trim()
    .optional()
    .refine((val) => !val || dateStringRegex.test(val), 'dateTo must be YYYY-MM-DD'),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});

export const adminUpdateOrderStatusSchema = z
  .object({
    status: z.enum(ORDER_STATUSES, {
      errorMap: () => ({ message: 'Invalid order status' }),
    }),
    note: z.string().trim().max(300, 'Note cannot exceed 300 characters').optional().default(''),
    adminNotes: z
      .string()
      .trim()
      .max(500, 'Admin notes cannot exceed 500 characters')
      .optional(),
    version: z
      .number({
        required_error: 'Order version is required for concurrency safety',
        invalid_type_error: 'Order version must be a positive integer',
      })
      .int('Order version must be a whole number')
      .min(1, 'Order version must be at least 1'),
  })
  .refine((data) => data.status !== 'cancelled' || data.note.trim().length >= 3, {
    path: ['note'],
    message: 'Cancellation reason is required (minimum 3 characters)',
  });

const billItemInputSchema = z.object({
  serviceId: z
    .string({ required_error: 'Service ID is required' })
    .regex(mongoIdRegex, 'Invalid service ID'),
  quantity: z
    .number({
      required_error: 'Quantity is required',
      invalid_type_error: 'Quantity must be a whole number',
    })
    .finite('Quantity must be a valid number')
    .int('Quantity must be a whole number')
    .min(1, 'Quantity must be at least 1')
    .max(100, 'Quantity cannot exceed 100 per item'),
});

export const adminEditOrderBillSchema = z.object({
  items: z
    .array(billItemInputSchema, { required_error: 'At least one item is required' })
    .min(1, 'Order must contain at least one item')
    .max(50, 'Maximum 50 items allowed'),
  discount: z
    .number({ invalid_type_error: 'Discount must be a whole PKR amount' })
    .finite('Discount must be a valid number')
    .int('Discount must be a whole PKR amount (no decimals)')
    .min(0, 'Discount cannot be negative')
    .optional()
    .default(0),
  reason: z
    .string({ required_error: 'Reason for bill edit is required' })
    .trim()
    .min(3, 'Reason must be at least 3 characters')
    .max(300, 'Reason cannot exceed 300 characters'),
  adminNotes: z
    .string()
    .trim()
    .max(500, 'Admin notes cannot exceed 500 characters')
    .optional(),
  version: z
    .number({
      required_error: 'Order version is required for concurrency safety',
      invalid_type_error: 'Order version must be a positive integer',
    })
    .int('Order version must be a whole number')
    .min(1, 'Order version must be at least 1'),
});

export const adminUpdateOrderPaymentSchema = z.object({
  paymentStatus: z.enum(PAYMENT_STATUSES, {
    errorMap: () => ({ message: 'Payment status must be unpaid or paid' }),
  }),
  version: z.number().int().min(1).optional(),
});

export const adminAssignRiderSchema = z.object({
  leg: z.enum(['pickup', 'delivery'], {
    errorMap: () => ({ message: 'Leg must be pickup or delivery' }),
  }),
  riderId: z
    .string()
    .regex(mongoIdRegex, 'Invalid rider ID')
    .nullable(),
});

export const adminRiderCashSummaryQuerySchema = z.object({
  range: z.enum(['today', 'all']).optional().default('today'),
  date: z
    .string()
    .trim()
    .optional()
    .refine((val) => !val || dateStringRegex.test(val), 'date must be YYYY-MM-DD'),
});
