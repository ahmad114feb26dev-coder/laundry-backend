import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(5000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  MONGO_URI: z.string().min(1, 'MONGO_URI is required').default('mongodb://127.0.0.1:27017/dha_laundry'),
  CLIENT_URL: z.string().min(1).default('http://localhost:5173'),
  JWT_ACCESS_SECRET: z
    .string()
    .min(16, 'JWT_ACCESS_SECRET must be at least 16 characters')
    .default('test_access_secret_at_least_32_characters_long'),
  JWT_REFRESH_SECRET: z
    .string()
    .min(16, 'JWT_REFRESH_SECRET must be at least 16 characters')
    .default('test_refresh_secret_at_least_32_characters_long'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_DAYS: z.coerce.number().int().positive().default(30),
  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  COOKIE_SAME_SITE: z.enum(['strict', 'lax', 'none']).default('lax'),
  BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  ADMIN_NAME: z.string().min(2).default('DHA Laundry Admin'),
  ADMIN_PHONE: z.string().regex(/^\+923\d{9}$/).default('+923001234567'),
  ADMIN_PASSWORD: z.string().min(8).default('Admin@12345'),
  MIN_ORDER_AMOUNT: z.coerce.number().int().min(0).default(200),
  DELIVERY_CHARGE: z.coerce.number().int().min(0).default(100),
  SLOT_MAX_CAPACITY: z.coerce.number().int().min(1).default(10),
  ENABLE_RIDER_MODULE: z.enum(['true', 'false']).default('true'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const data = parsed.data;

const allowedOrigins = data.CLIENT_URL.split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean);

const cookieSecure =
  data.COOKIE_SAME_SITE === 'none'
    ? true
    : data.COOKIE_SECURE !== undefined
      ? data.COOKIE_SECURE === 'true'
      : data.NODE_ENV === 'production';

export const env = {
  port: data.PORT,
  nodeEnv: data.NODE_ENV,
  isProduction: data.NODE_ENV === 'production',
  isTest: data.NODE_ENV === 'test',
  mongoUri: data.MONGO_URI,
  clientUrl: data.CLIENT_URL,
  allowedOrigins,
  jwtAccessSecret: data.JWT_ACCESS_SECRET,
  jwtRefreshSecret: data.JWT_REFRESH_SECRET,
  jwtAccessExpiresIn: data.JWT_ACCESS_EXPIRES_IN,
  jwtRefreshExpiresDays: data.JWT_REFRESH_EXPIRES_DAYS,
  cookieSecure,
  cookieSameSite: data.COOKIE_SAME_SITE,
  bcryptSaltRounds: data.BCRYPT_SALT_ROUNDS,
  admin: {
    name: data.ADMIN_NAME,
    phone: data.ADMIN_PHONE,
    password: data.ADMIN_PASSWORD,
  },
  order: {
    minOrderAmount: data.MIN_ORDER_AMOUNT,
    deliveryCharge: data.DELIVERY_CHARGE,
    slotMaxCapacity: data.SLOT_MAX_CAPACITY,
  },
  features: {
    riderModuleEnabled: data.ENABLE_RIDER_MODULE !== 'false',
  },
};
