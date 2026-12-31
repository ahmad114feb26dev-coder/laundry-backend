import { z } from 'zod';

const mongoIdRegex = /^[0-9a-fA-F]{24}$/;

export const riderOrderIdParamSchema = z.object({
  id: z.string().regex(mongoIdRegex, 'Invalid order ID'),
});

export const riderTasksQuerySchema = z.object({
  type: z.enum(['pickup', 'delivery', 'completed']).optional().default('pickup'),
});

export const riderDeliverOrderSchema = z.object({
  cashCollected: z
    .number({
      required_error: 'cashCollected amount is required',
      invalid_type_error: 'cashCollected must be a whole PKR amount',
    })
    .finite('cashCollected must be a valid number')
    .int('cashCollected must be a whole PKR amount')
    .min(0, 'cashCollected cannot be negative'),
});

export const riderFailedAttemptSchema = z.object({
  reason: z
    .string({ required_error: 'Reason is required' })
    .trim()
    .min(3, 'Reason must be at least 3 characters')
    .max(300, 'Reason cannot exceed 300 characters'),
});
