import { beforeAll, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ currentUser: null as null | { id: string; role: string } }));

vi.mock('../src/db/index.js', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const schema = await import('../src/db/schema.js');
  const { pushSchema } = await import('drizzle-kit/api');
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const { apply } = await pushSchema(schema as Record<string, unknown>, db as never);
  await apply();
  return { db, pool: { end: async () => {} } };
});

vi.mock('../src/lib/better-auth.js', () => ({
  auth: {
    api: {
      getSession: async () =>
        h.currentUser
          ? { user: { ...h.currentUser, email: 'x@y.z', name: 'T' } }
          : null,
    },
    handler: async () => new Response('n/a'),
  },
}));

vi.mock('../src/lib/email.js', () => ({ sendEmailSafe: async () => {} }));

let CLOUD = '';

describe('refund and payment amount limits (real SQL via PGlite)', () => {
  let app: { request: (u: string, i?: RequestInit) => Promise<Response> };
  let adminId = '';
  let clientUserId = '';
  let companyId = '';
  let orderId = '';

  const call = (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) =>
    app.request(path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Company-Id': companyId, ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  beforeAll(async () => {
    const { db } = await import('../src/db/index.js');
    const s = await import('../src/db/schema.js');
    const { createApp } = await import('../src/app.js');
    const { env } = await import('../src/env.js');
    CLOUD = `https://res.cloudinary.com/${env.CLOUDINARY_CLOUD_NAME || 'demo'}`;
    app = createApp() as never;

    const [admin] = await db
      .insert(s.users)
      .values({ name: 'Admin', email: 'a@t.id', role: 'ADMIN' })
      .returning();
    const [clientUser] = await db
      .insert(s.users)
      .values({ name: 'Client', email: 'c@t.id', role: 'CLIENT' })
      .returning();
    adminId = admin.id;
    clientUserId = clientUser.id;
    const [company] = await db
      .insert(s.companies)
      .values({ ownerId: adminId, name: 'Co', slug: 'co' })
      .returning();
    companyId = company.id;
    const [client] = await db
      .insert(s.companyClients)
      .values({ companyId, userId: clientUserId, name: 'Client', email: 'c@t.id' })
      .returning();
    const [order] = await db
      .insert(s.orders)
      .values({
        companyId,
        clientId: client.id,
        orderNumber: 'INV-1',
        source: 'MANUAL',
        status: 'IN_PRODUCTION',
        totalAmount: 1000,
        paidAmount: 400,
      } as never)
      .returning();
    orderId = order.id;
  });

  it('rejects refund above amount paid', async () => {
    h.currentUser = { id: adminId, role: 'ADMIN' };
    const res = await call('POST', `/api/admin/orders/${orderId}/adjustments`, {
      type: 'REFUND', amount: 500, reason: 'too much',
    });
    expect(res.status).toBe(400);
  });

  it('allows refund within paid amount, then blocks the total going over', async () => {
    h.currentUser = { id: adminId, role: 'ADMIN' };
    const ok = await call('POST', `/api/admin/orders/${orderId}/adjustments`, {
      type: 'REFUND', amount: 300, reason: 'partial',
    });
    expect(ok.status).toBe(201);
    const over = await call('POST', `/api/admin/orders/${orderId}/adjustments`, {
      type: 'REFUND', amount: 101, reason: 'again',
    });
    expect(over.status).toBe(400);
    const edge = await call('POST', `/api/admin/orders/${orderId}/adjustments`, {
      type: 'REFUND', amount: 100, reason: 'exact',
    });
    expect(edge.status).toBe(201);
  });

  it('rejects client payment above remaining bill', async () => {
    h.currentUser = { id: clientUserId, role: 'CLIENT' };
    const res = await call('POST', `/api/client/orders/${orderId}/payments`, {
      type: 'FULL', amount: 601, proofUrl: `${CLOUD}/image/a.png`,
    });
    expect(res.status).toBe(400);
  });

  it('accepts client payment up to remaining bill', async () => {
    h.currentUser = { id: clientUserId, role: 'CLIENT' };
    const res = await call('POST', `/api/client/orders/${orderId}/payments`, {
      type: 'FULL', amount: 600, proofUrl: `${CLOUD}/image/a.png`,
    });
    expect(res.status).toBe(201);
  });

  it('rejects non-cloudinary proof url', async () => {
    h.currentUser = { id: clientUserId, role: 'CLIENT' };
    const res = await call('POST', `/api/client/orders/${orderId}/payments`, {
      type: 'FULL', amount: 1, proofUrl: 'https://evil.com/a.png',
    });
    expect(res.status).toBe(400);
  });

  it('blocks another admin from this company', async () => {
    const { db } = await import('../src/db/index.js');
    const s = await import('../src/db/schema.js');
    const [other] = await db.insert(s.users).values({ name: 'O', email: 'o@t.id', role: 'ADMIN' }).returning();
    h.currentUser = { id: other.id, role: 'ADMIN' };
    const res = await call('POST', `/api/admin/orders/${orderId}/adjustments`, {
      type: 'REFUND', amount: 1, reason: 'hack',
    });
    expect(res.status).toBe(403);
  });
});
