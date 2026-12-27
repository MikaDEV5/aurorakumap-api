import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { and, desc, eq, gte, lte, type SQL } from 'drizzle-orm';
import { db } from '../db/index.js';
import { companyClients, orderAdjustments, orderPayments, orders } from '../db/schema.js';
import { computeFinanceSummary } from '../domain/finance.js';
import { requireAuth, requireRole, requireCompanyOwner } from '../middleware/auth.js';
import type { AppVariables } from '../app.js';

const createAdjustmentSchema = z.object({
  type: z.enum(['RETURN', 'REFUND']),
  amount: z.number().int().nonnegative(),
  quantity: z.number().int().nonnegative().optional().default(0),
  reason: z.string().min(3).max(500),
});

const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function parseDateBound(raw: string | undefined, endOfDay: boolean): Date | null {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const iso = endOfDay ? `${raw}T23:59:59.999Z` : `${raw}T00:00:00.000Z`;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function createFinanceRoutes() {
  const router = new Hono<{ Variables: AppVariables }>();

  router.use('*', requireAuth, requireRole('ADMIN'), requireCompanyOwner);

  router.get('/finance/summary', async (c) => {
    const company = c.get('company')!;
    const fromDate = parseDateBound(c.req.query('from'), false);
    const toDate = parseDateBound(c.req.query('to'), true);

    const orderConditions: SQL[] = [eq(orders.companyId, company.id)];
    if (fromDate) orderConditions.push(gte(orders.createdAt, fromDate));
    if (toDate) orderConditions.push(lte(orders.createdAt, toDate));

    const orderRows = await db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        status: orders.status,
        totalAmount: orders.totalAmount,
        paidAmount: orders.paidAmount,
        deadlineAt: orders.deadlineAt,
        createdAt: orders.createdAt,
        clientName: companyClients.name,
        institutionName: companyClients.institutionName,
      })
      .from(orders)
      .innerJoin(companyClients, eq(orders.clientId, companyClients.id))
      .where(and(...orderConditions));

    const paymentConditions: SQL[] = [eq(orderPayments.companyId, company.id)];
    if (fromDate) paymentConditions.push(gte(orderPayments.createdAt, fromDate));
    if (toDate) paymentConditions.push(lte(orderPayments.createdAt, toDate));

    const paymentRows = await db
      .select({
        id: orderPayments.id,
        orderId: orderPayments.orderId,
        orderNumber: orders.orderNumber,
        clientName: companyClients.name,
        type: orderPayments.type,
        amount: orderPayments.amount,
        status: orderPayments.status,
        proofUrl: orderPayments.proofUrl,
        createdAt: orderPayments.createdAt,
        verifiedAt: orderPayments.verifiedAt,
      })
      .from(orderPayments)
      .innerJoin(orders, eq(orderPayments.orderId, orders.id))
      .innerJoin(companyClients, eq(orders.clientId, companyClients.id))
      .where(and(...paymentConditions))
      .orderBy(desc(orderPayments.createdAt));

    const adjustmentConditions: SQL[] = [eq(orderAdjustments.companyId, company.id)];
    if (fromDate) adjustmentConditions.push(gte(orderAdjustments.createdAt, fromDate));
    if (toDate) adjustmentConditions.push(lte(orderAdjustments.createdAt, toDate));

    const adjustmentRows = await db
      .select({
        id: orderAdjustments.id,
        orderId: orderAdjustments.orderId,
        orderNumber: orders.orderNumber,
        clientName: companyClients.name,
        type: orderAdjustments.type,
        amount: orderAdjustments.amount,
        quantity: orderAdjustments.quantity,
        reason: orderAdjustments.reason,
        createdAt: orderAdjustments.createdAt,
      })
      .from(orderAdjustments)
      .innerJoin(orders, eq(orderAdjustments.orderId, orders.id))
      .innerJoin(companyClients, eq(orders.clientId, companyClients.id))
      .where(and(...adjustmentConditions))
      .orderBy(desc(orderAdjustments.createdAt));

    const summary = computeFinanceSummary({
      orders: orderRows,
      payments: paymentRows,
      adjustments: adjustmentRows,
    });

    return c.json(summary);
  });

  router.get('/orders/:orderId/adjustments', async (c) => {
    const company = c.get('company')!;
    const orderId = c.req.param('orderId');

    const rows = await db
      .select()
      .from(orderAdjustments)
      .where(
        and(eq(orderAdjustments.orderId, orderId), eq(orderAdjustments.companyId, company.id)),
      )
      .orderBy(desc(orderAdjustments.createdAt));

    return c.json({ adjustments: rows });
  });

  router.post(
    '/orders/:orderId/adjustments',
    zValidator('json', createAdjustmentSchema),
    async (c) => {
      const company = c.get('company')!;
      const user = c.get('user')!;
      const orderId = c.req.param('orderId');
      const input = c.req.valid('json');

      const [order] = await db
        .select({
          id: orders.id,
          paidAmount: orders.paidAmount,
          deliveredAt: orders.deliveredAt,
        })
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.companyId, company.id)))
        .limit(1);

      if (!order) {
        return c.json({ error: 'Order not found' }, 404);
      }

      if (order.deliveredAt && Date.now() - order.deliveredAt.getTime() > ONE_WEEK_MS) {
        return c.json(
          { error: 'Batas waktu pencatatan retur/refund (7 hari setelah diterima) telah berakhir' },
          409,
        );
      }

      if (input.type === 'REFUND') {
        const prior = await db
          .select({ amount: orderAdjustments.amount })
          .from(orderAdjustments)
          .where(and(eq(orderAdjustments.orderId, order.id), eq(orderAdjustments.type, 'REFUND')));
        const refunded = prior.reduce((sum, r) => sum + r.amount, 0);
        if (refunded + input.amount > order.paidAmount) {
          return c.json({ error: 'Refund melebihi jumlah yang sudah dibayar' }, 400);
        }
      }

      const [created] = await db
        .insert(orderAdjustments)
        .values({
          orderId: order.id,
          companyId: company.id,
          type: input.type,
          amount: input.amount,
          quantity: input.quantity,
          reason: input.reason,
          createdBy: user.id,
        })
        .returning();

      return c.json({ adjustment: created }, 201);
    },
  );

  return router;
}
