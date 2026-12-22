import { Hono } from 'hono';
import { and, desc, eq, gte, lte, type SQL } from 'drizzle-orm';
import { db } from '../db/index.js';
import { companyClients, orderPayments, orders } from '../db/schema.js';
import { computeFinanceSummary } from '../domain/finance.js';
import { requireAuth, requireRole, requireCompanyOwner } from '../middleware/auth.js';
import type { AppVariables } from '../app.js';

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

    const summary = computeFinanceSummary({
      orders: orderRows,
      payments: paymentRows,
    });

    return c.json(summary);
  });

  return router;
}
