import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { isCloudinaryUrl, rateLimit, safeEqual } from '../src/lib/security.js';

describe('isCloudinaryUrl', () => {
  it('accepts cloudinary https urls', () => {
    expect(isCloudinaryUrl('https://res.cloudinary.com/demo/image/upload/a.png', 'demo')).toBe(true);
    expect(isCloudinaryUrl('https://res.cloudinary.com/demo/image/upload/a.png', '')).toBe(true);
  });
  it('rejects other hosts, http, other cloud, credentials, junk', () => {
    expect(isCloudinaryUrl('http://res.cloudinary.com/demo/a.png', 'demo')).toBe(false);
    expect(isCloudinaryUrl('https://evil.com/demo/a.png', 'demo')).toBe(false);
    expect(isCloudinaryUrl('https://res.cloudinary.com.evil.com/demo/a.png', 'demo')).toBe(false);
    expect(isCloudinaryUrl('https://res.cloudinary.com/other/a.png', 'demo')).toBe(false);
    expect(isCloudinaryUrl('https://user:pw@res.cloudinary.com/demo/a.png', 'demo')).toBe(false);
    expect(isCloudinaryUrl('javascript:alert(1)', 'demo')).toBe(false);
    expect(isCloudinaryUrl('not a url', 'demo')).toBe(false);
  });
});

describe('safeEqual', () => {
  it('compares strings', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('rateLimit', () => {
  it('returns 429 after max hits (outside test env)', async () => {
    const prev = process.env.NODE_ENV;
    const { env } = await import('../src/env.js');
    const old = env.NODE_ENV;
    (env as { NODE_ENV: string }).NODE_ENV = 'development';
    try {
      const app = new Hono();
      app.use('*', rateLimit({ windowMs: 60_000, max: 2, key: 't' }));
      app.get('/', (c) => c.text('ok'));
      const hit = () => app.request('/', { headers: { 'x-forwarded-for': '1.2.3.4' } });
      expect((await hit()).status).toBe(200);
      expect((await hit()).status).toBe(200);
      const blocked = await hit();
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get('Retry-After')).toBeTruthy();
      const other = await app.request('/', { headers: { 'x-forwarded-for': '9.9.9.9' } });
      expect(other.status).toBe(200);
    } finally {
      (env as { NODE_ENV: string }).NODE_ENV = old;
      process.env.NODE_ENV = prev;
    }
  });
});
