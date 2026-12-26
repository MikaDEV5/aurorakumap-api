import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { companies, companyClients, orderItems, orders } from '../db/schema.js';
import { generateInvoicePdfBuffer } from './invoice-pdf.js';
import type { EmailAttachment } from './email.js';

export async function buildOrderInvoiceAttachment(
  orderId: string,
): Promise<EmailAttachment | null> {
  try {
    const [row] = await db
      .select({ order: orders, company: companies, client: companyClients })
      .from(orders)
      .innerJoin(companies, eq(orders.companyId, companies.id))
      .innerJoin(companyClients, eq(orders.clientId, companyClients.id))
      .where(eq(orders.id, orderId))
      .limit(1);

    if (!row || row.order.status === 'REQUESTED' || row.order.totalAmount <= 0) {
      return null;
    }

    const items = await db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, row.order.id));

    const pdfBuffer = await generateInvoicePdfBuffer({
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

    return {
      filename: `${row.order.orderNumber}.pdf`,
      content: pdfBuffer,
      contentType: 'application/pdf',
    };
  } catch (err) {
    console.error('[Invoice Attachment Error]', err);
    return null;
  }
}
