import crypto from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import { z } from 'zod';
import { env } from '../env.js';

/** Only https://res.cloudinary.com/<cloud>/... (cloud name enforced when configured). */
export function isCloudinaryUrl(value: string, cloudName: string = env.CLOUDINARY_CLOUD_NAME): boolean {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.hostname !== 'res.cloudinary.com' || u.username || u.password) {
      return false;
    }
    if (cloudName && !u.pathname.startsWith(`/${cloudName}/`)) return false;
    return true;
  } catch {
    return false;
  }
}

export const cloudinaryUrlSchema = z
  .string()
  .max(2048)
  .refine((v) => isCloudinaryUrl(v), 'URL harus berasal dari Cloudinary (https)');

export function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Cross-Origin-Resource-Policy', 'same-site');
  c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  if (env.NODE_ENV === 'production') {
    c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
};

/** Simple in-memory fixed-window limiter (single instance). */
export function rateLimit(opts: { windowMs: number; max: number; key?: string }): MiddlewareHandler {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return async (c, next) => {
    if (env.NODE_ENV === 'test') return next();
    const now = Date.now();
    const ip =
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
      c.req.header('x-real-ip') ||
      'unknown';
    const k = `${opts.key ?? ''}:${ip}`;
    if (hits.size > 10000) {
      for (const [key, v] of hits) if (v.resetAt <= now) hits.delete(key);
    }
    const entry = hits.get(k);
    if (!entry || entry.resetAt <= now) {
      hits.set(k, { count: 1, resetAt: now + opts.windowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > opts.max) {
      c.header('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      return c.json({ error: 'Terlalu banyak permintaan, coba lagi nanti' }, 429);
    }
    return next();
  };
}
