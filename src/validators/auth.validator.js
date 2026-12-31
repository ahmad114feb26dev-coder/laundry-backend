import { z } from 'zod';
import { PAKISTAN_PHONE_REGEX } from '../utils/phone.js';

export const phoneSchema = z
  .string({ required_error: 'Phone number is required' })
  .trim()
  .regex(PAKISTAN_PHONE_REGEX, 'Phone number must be in +923XXXXXXXXX format');

export const passwordSchema = z
  .string({ required_error: 'Password is required' })
  .min(8, 'Password must be at least 8 characters')
  .max(72, 'Password must be at most 72 characters')
  .regex(/[A-Za-z]/, 'Password must include at least one letter')
  .regex(/\d/, 'Password must include at least one number');

export const customerAddressSchema = z.object({
  houseNo: z
    .string({ required_error: 'House number is required' })
    .trim()
    .min(1, 'House number is required')
    .max(60, 'House number is too long'),
  street: z
    .string({ required_error: 'Street is required' })
    .trim()
    .min(1, 'Street is required')
    .max(120, 'Street is too long'),
  phase: z.coerce
    .number({
      required_error: 'DHA Phase is required',
      invalid_type_error: 'DHA Phase must be between 1 and 4',
    })
    .int('DHA Phase must be a whole number')
    .min(1, 'DHA Phase must be between 1 and 4')
    .max(4, 'DHA Phase must be between 1 and 4'),
  landmark: z
    .string()
    .trim()
    .max(120, 'Landmark is too long')
    .optional()
    .default(''),
});

// Unknown keys (such as `role: "admin"`) are intentionally stripped so public signup always creates a customer.
export const registerSchema = z.object({
  name: z
    .string({ required_error: 'Name is required' })
    .trim()
    .min(2, 'Name must be at least 2 characters')
    .max(80, 'Name must be at most 80 characters'),
  phone: phoneSchema,
  password: passwordSchema,
  address: customerAddressSchema,
});

export const loginSchema = z.object({
  phone: phoneSchema,
  password: z
    .string({ required_error: 'Password is required' })
    .min(1, 'Password is required'),
});

export const updateProfileSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Name must be at least 2 characters')
      .max(80, 'Name must be at most 80 characters')
      .optional(),
    address: customerAddressSchema.optional(),
  })
  .refine((data) => data.name !== undefined || data.address !== undefined, {
    message: 'Provide at least one field to update',
  });

export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string({ required_error: 'Current password is required' })
      .min(1, 'Current password is required'),
    newPassword: passwordSchema,
  })
  .refine((data) => data.currentPassword !== data.newPassword, {
    path: ['newPassword'],
    message: 'New password must be different from current password',
  });
