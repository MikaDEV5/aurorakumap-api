import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';

describe('zod v4 + zValidator', () => {
  const app = new Hono();
  app.post('/', zValidator('json', z.object({ n: z.number().int().positive(), e: z.string().email() })), (c) =>
    c.json(c.req.valid('json')),
  );
  const post = (body: unknown) =>
    app.request('/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  it('accepts valid input', async () => {
    expect((await post({ n: 1, e: 'a@b.com' })).status).toBe(200);
  });
  it('rejects invalid input', async () => {
    expect((await post({ n: -1, e: 'x' })).status).toBe(400);
  });
});
