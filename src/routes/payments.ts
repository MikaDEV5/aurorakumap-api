import { cloudinaryUrlSchema } from '../lib/security.js';
import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import {
  companies,
  companyClients,
  notifications,
  orderPayments,
  orderStatusLogs,
  orders,
  users,
} from '../db/schema.js';
import { sendEmailSafe } from '../lib/email.js';
import { renderEmailHtml } from '../lib/email-templates.js';
import { buildOrderInvoiceAttachment } from '../lib/invoice-attachment.js';
import { requireAuth, requireRole, requireCompanyOwner } from '../middleware/auth.js';
import { env } from '../env.js';
import type { AppVariables } from '../app.js';

const createPaymentSchema = z.object({
  type: z.enum(['DP', 'FINAL', 'FULL']),
  amount: z.number().int().positive(),
  proofUrl: cloudinaryUrlSchema,
});

const rejectPaymentSchema = z.object({
  rejectionReason: z.string().min(3).max(500),
});

export function createClientPaymentRoutes() {
  const router = new Hono<{ Variables: AppVariables }>();

  router.use('*', requireAuth, requireRole('CLIENT'));

  router.post(
    '/orders/:orderId/payments',
    zValidator('json', createPaymentSchema),
    async (c) => {
      const user = c.get('user')!;
      const orderId = c.req.param('orderId');
      const input = c.req.valid('json');

      const [row] = await db
        .select({ order: orders, client: companyClients, company: companies })
        .from(orders)
        .innerJoin(companyClients, eq(orders.clientId, companyClients.id))
        .innerJoin(companies, eq(orders.companyId, companies.id))
        .where(eq(orders.id, orderId))
        .limit(1);

      if (!row || row.client.userId !== user.id) {
        return c.json({ error: 'Order not found' }, 404);
      }

      const remainingDue = row.order.totalAmount - row.order.paidAmount;
      if (input.amount > remainingDue) {
        return c.json({ error: 'Nominal melebihi sisa tagihan' }, 400);
      }

      const [payment] = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(orderPayments)
          .values({
            orderId: row.order.id,
            companyId: row.order.companyId,
            type: input.type,
            amount: input.amount,
            proofUrl: input.proofUrl,
            status: 'PENDING',
          })
          .returning();

        await tx.insert(notifications).values({
          companyId: row.order.companyId,
          userId: row.company.ownerId,
          type: 'PAYMENT_UPLOADED',
          title: `Bukti bayar ${input.type}: ${row.order.orderNumber}`,
          message: `${row.client.name} mengunggah bukti pembayaran sebesar Rp ${input.amount.toLocaleString('id-ID')}.`,
        });

        return [created];
      });

      const [owner] = await db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, row.company.ownerId))
        .limit(1);
      const adminEmail = row.company.email ?? owner?.email;
      if (adminEmail) {
        await sendEmailSafe({
          to: adminEmail,
          subject: `[${row.company.name}] Bukti Bayar ${input.type} — ${row.order.orderNumber}`,
          html: renderEmailHtml({
            companyName: row.company.name,
            badge: { label: 'Perlu Validasi', tone: 'warning' },
            title: `Bukti Pembayaran ${input.type} Diunggah`,
            paragraphs: [
              `${row.client.name} telah mengunggah bukti transfer untuk pesanan ${row.order.orderNumber}. Silakan periksa dan validasi.`,
            ],
            details: [
              { label: 'Nomor Pesanan', value: row.order.orderNumber },
              { label: 'Jenis', value: input.type },
              { label: 'Nominal', value: `Rp ${input.amount.toLocaleString('id-ID')}` },
            ],
            previews: [
              { kind: 'image', label: 'Bukti Transfer Client', url: input.proofUrl },
            ],
            cta: {
              label: 'Validasi di Dashboard Admin',
              url: `${env.WEB_APP_URL}/admin/orders/${row.order.id}`,
            },
          }),
        });
      }

      return c.json({ payment }, 201);
    },
  );

  return router;
}

export function createAdminPaymentRoutes() {
  const router = new Hono<{ Variables: AppVariables }>();

  router.use('*', requireAuth, requireRole('ADMIN'), requireCompanyOwner);

  router.post('/payments/:paymentId/verify', async (c) => {
    const company = c.get('company')!;
    const user = c.get('user')!;
    const paymentId = c.req.param('paymentId');

    const [payment] = await db
      .select()
      .from(orderPayments)
      .where(and(eq(orderPayments.id, paymentId), eq(orderPayments.companyId, company.id)))
      .limit(1);

    if (!payment) {
      return c.json({ error: 'Payment not found' }, 404);
    }
    if (payment.status !== 'PENDING') {
      return c.json({ error: 'Payment already processed' }, 409);
    }

    const result = await db.transaction(async (tx) => {
      const [verifiedPayment] = await tx
        .update(orderPayments)
        .set({
          status: 'VERIFIED',
          verifiedBy: user.id,
          verifiedAt: new Date(),
        })
        .where(eq(orderPayments.id, payment.id))
        .returning();

      const verifiedRows = await tx
        .select({ amount: orderPayments.amount })
        .from(orderPayments)
        .where(
          and(
            eq(orderPayments.orderId, payment.orderId),
            eq(orderPayments.status, 'VERIFIED'),
          ),
        );

      const newPaidAmount = verifiedRows.reduce((sum, r) => sum + r.amount, 0);

      const [order] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, payment.orderId))
        .limit(1);

      const nextStatus =
        order.status === 'AWAITING_PAYMENT' ? 'IN_PRODUCTION' : order.status;

      const [updatedOrder] = await tx
        .update(orders)
        .set({
          paidAmount: newPaidAmount,
          status: nextStatus,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, order.id))
        .returning();

      if (nextStatus !== order.status) {
        await tx.insert(orderStatusLogs).values({
          orderId: order.id,
          companyId: company.id,
          fromStatus: order.status,
          toStatus: nextStatus,
          actorUserId: user.id,
          note: `Pembayaran ${payment.type} diverifikasi`,
        });
      }

      return { payment: verifiedPayment, order: updatedOrder };
    });

    const [client] = await db
      .select()
      .from(companyClients)
      .where(eq(companyClients.id, result.order.clientId))
      .limit(1);

    if (client) {
      const invoiceAttachment = await buildOrderInvoiceAttachment(result.order.id);
      const remaining = Math.max(0, result.order.totalAmount - result.order.paidAmount);
      await sendEmailSafe({
        to: client.email,
        subject: `[${company.name}] Pembayaran Diverifikasi — ${result.order.orderNumber}`,
        html: renderEmailHtml({
          companyName: company.name,
          badge: { label: 'Tervalidasi', tone: 'success' },
          title: 'Pembayaran Berhasil Diverifikasi',
          greeting: `Halo ${client.name},`,
          paragraphs: [
            `Pembayaran ${payment.type} sebesar Rp ${payment.amount.toLocaleString('id-ID')} telah kami verifikasi. Invoice terbaru dalam format PDF kami lampirkan pada email ini.`,
          ],
          details: [
            { label: 'Nomor Pesanan', value: result.order.orderNumber },
            { label: 'Status Pesanan', value: result.order.status },
            { label: 'Sudah Dibayar', value: `Rp ${result.order.paidAmount.toLocaleString('id-ID')}` },
            { label: 'Sisa Tagihan', value: `Rp ${remaining.toLocaleString('id-ID')}` },
          ],
          previews: [
            { kind: 'image', label: 'Bukti Pembayaran', url: payment.proofUrl },
            ...(invoiceAttachment
              ? [
                  {
                    kind: 'pdf' as const,
                    label: invoiceAttachment.filename,
                    url: `${env.WEB_APP_URL}/client/orders/${result.order.id}`,
                  },
                ]
              : []),
          ],
          cta: {
            label: 'Lihat Detail Pesanan',
            url: `${env.WEB_APP_URL}/client/orders/${result.order.id}`,
          },
        }),
        attachments: invoiceAttachment ? [invoiceAttachment] : undefined,
      });
    }

    return c.json(result);
  });

  router.post(
    '/payments/:paymentId/reject',
    zValidator('json', rejectPaymentSchema),
    async (c) => {
      const company = c.get('company')!;
      const user = c.get('user')!;
      const paymentId = c.req.param('paymentId');
      const { rejectionReason } = c.req.valid('json');

      const [payment] = await db
        .select()
        .from(orderPayments)
        .where(and(eq(orderPayments.id, paymentId), eq(orderPayments.companyId, company.id)))
        .limit(1);

      if (!payment) {
        return c.json({ error: 'Payment not found' }, 404);
      }
      if (payment.status !== 'PENDING') {
        return c.json({ error: 'Payment already processed' }, 409);
      }

      const [updated] = await db
        .update(orderPayments)
        .set({
          status: 'REJECTED',
          rejectionReason,
          verifiedBy: user.id,
          verifiedAt: new Date(),
        })
        .where(eq(orderPayments.id, payment.id))
        .returning();

      const [order] = await db
        .select()
        .from(orders)
        .where(eq(orders.id, payment.orderId))
        .limit(1);
      const [client] = order
        ? await db
            .select()
            .from(companyClients)
            .where(eq(companyClients.id, order.clientId))
            .limit(1)
        : [];

      if (client && order) {
        await sendEmailSafe({
          to: client.email,
          subject: `[${company.name}] Pembayaran Ditolak — ${order.orderNumber}`,
          html: renderEmailHtml({
            companyName: company.name,
            badge: { label: 'Ditolak', tone: 'danger' },
            title: 'Bukti Pembayaran Perlu Diunggah Ulang',
            greeting: `Halo ${client.name},`,
            paragraphs: [
              `Maaf, bukti pembayaran ${payment.type} untuk pesanan ${order.orderNumber} belum dapat kami verifikasi.`,
              'Silakan unggah ulang bukti transfer yang jelas melalui Dashboard Client.',
            ],
            details: [
              { label: 'Nomor Pesanan', value: order.orderNumber },
              { label: 'Alasan Penolakan', value: rejectionReason },
            ],
            previews: [
              { kind: 'image', label: 'Bukti yang Ditolak', url: payment.proofUrl },
            ],
            cta: {
              label: 'Upload Ulang Bukti Bayar',
              url: `${env.WEB_APP_URL}/client/orders/${order.id}`,
            },
          }),
        });
      }

      return c.json({ payment: updated });
    },
  );

  return router;
}
