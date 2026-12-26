import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DATABASE_URL: z.string().min(1).default('postgresql://postgres:postgres@localhost:5432/arqisya'),
  JWT_SECRET: z.string().min(16).default('dev-secret-change-this-in-production-32chars'),
  BETTER_AUTH_SECRET: z.string().min(16).default('dev-better-auth-secret-change-me-32chars'),
  BETTER_AUTH_URL: z.string().url().default('http://localhost:4000'),
  WEB_APP_URL: z.string().url().default('http://localhost:3000'),
  CLOUDINARY_CLOUD_NAME: z.string().default(''),
  CLOUDINARY_API_KEY: z.string().default(''),
  CLOUDINARY_API_SECRET: z.string().default(''),
  GMAIL_USER: z.string().default(''),
  GMAIL_APP_PASSWORD: z.string().default(''),
  EMAIL_FROM: z.string().default(''),
  CRON_SECRET: z.string().default('dev-cron-secret'),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
});

export type Env = z.infer<typeof envSchema>;

export const env: Env = envSchema.parse(process.env);

if (env.NODE_ENV === 'production') {
  const problems: string[] = [];
  const weak = (v: string) => v.startsWith('dev-') || v.startsWith('change-this') || v.length < 32;
  if (weak(env.BETTER_AUTH_SECRET)) problems.push('BETTER_AUTH_SECRET');
  if (weak(env.JWT_SECRET)) problems.push('JWT_SECRET');
  if (weak(env.CRON_SECRET)) problems.push('CRON_SECRET');
  if (!env.WEB_APP_URL.startsWith('https://')) problems.push('WEB_APP_URL (harus https)');
  if (!env.BETTER_AUTH_URL.startsWith('https://')) problems.push('BETTER_AUTH_URL (harus https)');
  if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_SECRET) problems.push('CLOUDINARY_*');
  if (problems.length) {
    throw new Error('Konfigurasi produksi tidak aman: ' + problems.join(', '));
  }
}
