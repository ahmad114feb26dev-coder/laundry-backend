import { z } from 'zod';
import { ORDER_STATUSES } from '../models/Order.js';
import { TIME_SLOT_IDS } from '../config/orderConfig.js';
import { customerAddressSchema, phoneSchema } from './auth.validator.js';

const mongoIdRegex = /^[0-9a-fA-F]{24}$/;
const dateStringRegex = /^\d{4}-\d{2}-\d{2}$/;

export const orderIdParamSchema = z.object({
  id: z.string().regex(mongoIdRegex, 'Invalid order ID'),
});

export const timeSlotsQuerySchema = z.object({
  date: z
    .string()
    .trim()
    .regex(dateStringRegex, 'Date must be in YYYY-MM-DD format')
    .optional(),
});

const orderItemInputSchema = z.object({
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

// Unknown keys (such as client-supplied pricePerPiece, subtotal, totalAmount, deliveryCharge, status)
// are stripped by Zod so pricing and status are strictly server-controlled.
export const createOrderSchema = z.object({
  items: z
    .array(orderItemInputSchema, { required_error: 'At least one item is required' })
    .min(1, 'Add at least one item to place an order')
    .max(50, 'Maximum 50 item lines allowed per order'),
  pickupDate: z
    .string({ required_error: 'Pickup date is required' })
    .trim()
    .regex(dateStringRegex, 'Pickup date must be in YYYY-MM-DD format'),
  timeSlot: z.enum(TIME_SLOT_IDS, {
    errorMap: () => ({ message: `Time slot must be one of: ${TIME_SLOT_IDS.join(', ')}` }),
  }),
  address: customerAddressSchema,
  contactPhone: phoneSchema,
  instructions: z
    .string()
    .trim()
    .max(300, 'Instructions cannot exceed 300 characters')
    .optional()
    .default(''),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export const listMyOrdersQuerySchema = z.object({
  type: z.enum(['all', 'active', 'past']).optional().default('all'),
  status: z.enum(['all', ...ORDER_STATUSES]).optional().default('all'),
  search: z.string().trim().max(50).optional().default(''),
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
