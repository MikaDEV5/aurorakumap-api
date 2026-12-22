import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { companies, companyClients, orderItems, orders } from '../db/schema.js';
import { generateInvoicePdfBuffer } from '../lib/invoice-pdf.js';
import { requireAuth } from '../middleware/auth.js';
import type { AppVariables } from '../app.js';

export function createInvoiceRoutes() {
  const router = new Hono<{ Variables: AppVariables }>();

  router.use('*', requireAuth);

  router.get('/orders/:orderId/invoice.pdf', async (c) => {
    const user = c.get('user')!;
    const orderId = c.req.param('orderId');

    const [row] = await db
      .select({ order: orders, company: companies, client: companyClients })
      .from(orders)
      .innerJoin(companies, eq(orders.companyId, companies.id))
      .innerJoin(companyClients, eq(orders.clientId, companyClients.id))
      .where(eq(orders.id, orderId))
      .limit(1);

    if (!row) {
      return c.json({ error: 'Order not found' }, 404);
    }

    const isOwnerAdmin = user.role === 'ADMIN' && row.company.ownerId === user.id;
    const isOrderClient = user.role === 'CLIENT' && row.client.userId === user.id;

    if (!isOwnerAdmin && !isOrderClient) {
      return c.json({ error: 'Forbidden' }, 403);
    }

    const items = await db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, row.order.id));

    const pdf = await generateInvoicePdfBuffer({
      company: row.company,
      client: row.client,
      order: {
        orderNumber: row.order.orderNumber,
        issuedAt: row.order.createdAt,
        deadlineAt: row.order.deadlineAt,
        paymentScheme: row.order.paymentScheme,
        subtotal: row.order.subtotal,
        discountAmount: row.order.discountAmount,
        shippingCost: row.order.shippingCost,
        taxAmount: row.order.taxAmount,
        totalAmount: row.order.totalAmount,
        dpAmount: row.order.dpAmount,
        paidAmount: row.order.paidAmount,
      },
      items,
    });

    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${row.order.orderNumber}.pdf"`,
      },
    });
  });

  return router;
}
