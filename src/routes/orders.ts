import { cloudinaryUrlSchema } from '../lib/security.js';
import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { and, asc, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import {
  companies,
  companyClients,
  notifications,
  orderComplaints,
  complaintAttachments,
  orderItems,
  orderPayments,
  orderStatusLogs,
  orders,
  users,
} from '../db/schema.js';
import { calculateOrderTotals } from '../domain/pricing.js';
import { assertOrderTransition, classifyDeadline } from '../domain/order-state.js';
import { ensureClientAccount } from '../domain/clients.js';
import { sendEmailSafe } from '../lib/email.js';
import { renderEmailHtml } from '../lib/email-templates.js';
import { buildOrderInvoiceAttachment } from '../lib/invoice-attachment.js';
import { requireAuth, requireRole, requireCompanyOwner } from '../middleware/auth.js';
import { env } from '../env.js';
import type { AppVariables } from '../app.js';

const orderItemInputSchema = z.object({
  productType: z.string().min(1).max(80),
  title: z.string().min(1).max(160),
  specification: z.string().min(1).max(2000),
  quantity: z.number().int().positive(),
  unitPrice: z.number().int().nonnegative().optional().default(0),
});

const publicOrderSchema = z.object({
  clientName: z.string().min(2).max(120),
  clientEmail: z.string().email(),
  clientPhone: z.string().max(40).optional(),
  institutionName: z.string().max(160).optional(),
  address: z.string().max(500).optional(),
  notes: z.string().max(2000).optional(),
  paymentPreference: z.enum(['FULL', 'DP']).optional(),
  items: z.array(orderItemInputSchema).min(1),
});

const manualOrderSchema = publicOrderSchema.extend({
  deadlineAt: z.string().datetime().optional(),
  discountAmount: z.number().int().nonnegative().optional().default(0),
  shippingCost: z.number().int().nonnegative().optional().default(0),
  taxAmount: z.number().int().nonnegative().optional().default(0),
  paymentScheme: z.enum(['FULL', 'DP']).optional(),
  dpAmount: z.number().int().nonnegative().optional().default(0),
  issueInvoiceNow: z.boolean().optional().default(false),
});

const quoteOrderSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string().uuid().optional(),
        productType: z.string().min(1).max(80),
        title: z.string().min(1).max(160),
        specification: z.string().min(1).max(2000),
        quantity: z.number().int().positive(),
        unitPrice: z.number().int().nonnegative(),
      }),
    )
    .min(1),
  discountAmount: z.number().int().nonnegative().default(0),
  shippingCost: z.number().int().nonnegative().default(0),
  taxAmount: z.number().int().nonnegative().default(0),
  paymentScheme: z.enum(['FULL', 'DP']),
  dpAmount: z.number().int().nonnegative().default(0),
  deadlineAt: z.string().datetime(),
  note: z.string().max(1000).optional(),
});

const statusUpdateSchema = z.object({
  status: z.enum(['IN_PRODUCTION', 'READY_TO_SHIP', 'IN_TRANSIT', 'CANCELLED']),
  finishedProofUrl: cloudinaryUrlSchema.optional(),
  note: z.string().max(1000).optional(),
});

const confirmDeliverySchema = z.object({
  deliveryProofUrl: cloudinaryUrlSchema,
  note: z.string().max(1000).optional(),
});

function buildOrderNumber(now = new Date()): string {
  const ym = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const rand = Math.floor(1000 + Math.random() * 9000);
  const ts = String(now.getTime()).slice(-4);
  return `INV-${ym}-${ts}${rand}`;
}

async function getOrderDetail(orderId: string) {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order) return null;

  const [company] = await db
    .select({
      id: companies.id,
      name: companies.name,
      slug: companies.slug,
      logoUrl: companies.logoUrl,
      phone: companies.phone,
      email: companies.email,
      bankName: companies.bankName,
      bankAccountNumber: companies.bankAccountNumber,
      bankAccountHolder: companies.bankAccountHolder,
    })
    .from(companies)
    .where(eq(companies.id, order.companyId))
    .limit(1);

  const [client] = await db
    .select()
    .from(companyClients)
    .where(eq(companyClients.id, order.clientId))
    .limit(1);

  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
  const payments = await db
    .select()
    .from(orderPayments)
    .where(eq(orderPayments.orderId, order.id))
    .orderBy(desc(orderPayments.createdAt));

  const complaints = await db
    .select()
    .from(orderComplaints)
    .where(eq(orderComplaints.orderId, order.id))
    .orderBy(desc(orderComplaints.createdAt));

  const complaintsWithAttachments = await Promise.all(
    complaints.map(async (cmp) => {
      const attachments = await db
        .select()
        .from(complaintAttachments)
        .where(eq(complaintAttachments.complaintId, cmp.id));
      return { ...cmp, attachments };
    }),
  );

  const logs = await db
    .select()
    .from(orderStatusLogs)
    .where(eq(orderStatusLogs.orderId, order.id))
    .orderBy(desc(orderStatusLogs.createdAt));

  return {
    order: {
      ...order,
      deadlineBucket: classifyDeadline(order.deadlineAt, order.status),
      remainingAmount: Math.max(0, order.totalAmount - order.paidAmount),
    },
    company,
    client,
    items,
    payments,
    complaints: complaintsWithAttachments,
    logs,
  };
}

export function createPublicOrderRoutes() {
  const router = new Hono();

  router.post('/:slug/orders', zValidator('json', publicOrderSchema), async (c) => {
    const slug = c.req.param('slug').trim().toLowerCase();
    const input = c.req.valid('json');

    const [company] = await db
      .select()
      .from(companies)
      .where(eq(companies.slug, slug))
      .limit(1);

    if (!company) {
      return c.json({ error: 'Perusahaan tidak ditemukan' }, 404);
    }

    const result = await db.transaction(async (tx) => {
      const clientInfo = await ensureClientAccount(tx, {
        companyId: company.id,
        name: input.clientName,
        email: input.clientEmail,
        phone: input.clientPhone,
        institutionName: input.institutionName,
        address: input.address,
      });

      const [order] = await tx
        .insert(orders)
        .values({
          companyId: company.id,
          clientId: clientInfo.clientId,
          orderNumber: buildOrderNumber(),
          source: 'LANDING_PAGE',
          status: 'REQUESTED',
          notes: input.notes ?? null,
          paymentPreference: input.paymentPreference ?? null,
        })
        .returning();

      await tx.insert(orderItems).values(
        input.items.map((item) => ({
          orderId: order.id,
          productType: item.productType,
          title: item.title,
          specification: item.specification,
          quantity: item.quantity,
          unitPrice: 0,
          lineTotal: 0,
        })),
      );

      await tx.insert(orderStatusLogs).values({
        orderId: order.id,
        companyId: company.id,
        fromStatus: null,
        toStatus: 'REQUESTED',
        actorUserId: clientInfo.userId,
        note: 'Pesanan masuk dari landing page',
      });

      await tx.insert(notifications).values({
        companyId: company.id,
        userId: company.ownerId,
        type: 'NEW_ORDER',
        title: `Pesanan baru: ${order.orderNumber}`,
        message: `${input.clientName} (${input.institutionName ?? input.clientEmail}) mengajukan ${input.items.length} item.`,
      });

      return { order, clientInfo };
    });

    const [owner] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, company.ownerId))
      .limit(1);

    const adminRecipient = company.email ?? owner?.email;
    if (adminRecipient) {
      await sendEmailSafe({
        to: adminRecipient,
        subject: `[${company.name}] Pesanan Baru ${result.order.orderNumber}`,
        html: renderEmailHtml({
          companyName: company.name,
          badge: { label: 'Pesanan Baru', tone: 'brand' },
          title: `Permintaan Pesanan ${result.order.orderNumber}`,
          paragraphs: [
            `Pesanan baru masuk dari landing page oleh ${input.clientName}. Mohon periksa spesifikasi dan tetapkan harga, skema pembayaran, serta deadline produksi.`,
          ],
          details: [
            { label: 'Nomor Pesanan', value: result.order.orderNumber },
            { label: 'Pemesan', value: input.clientName },
            { label: 'Instansi', value: input.institutionName ?? '-' },
            { label: 'Email Client', value: input.clientEmail },
            { label: 'Jumlah Item', value: `${input.items.length} item` },
          ],
          cta: {
            label: 'Tinjau di Dashboard Admin',
            url: `${env.WEB_APP_URL}/admin/orders/${result.order.id}`,
          },
        }),
      });
    }

    await sendEmailSafe({
      to: input.clientEmail,
      subject: `[${company.name}] Konfirmasi Pesanan ${result.order.orderNumber}`,
      html: renderEmailHtml({
        companyName: company.name,
        badge: { label: 'Request Diterima', tone: 'brand' },
        title: `Konfirmasi Pesanan ${result.order.orderNumber}`,
        greeting: `Halo ${input.clientName},`,
        paragraphs: [
          `Terima kasih telah mengajukan pesanan di ${company.name}. Tim kami akan segera memeriksa spesifikasi dan mengirimkan invoice resmi beserta jadwal deadline produksi.`,
          result.clientInfo.activationToken
            ? 'Karena ini pesanan pertama Anda, silakan buat password untuk memantau status pesanan dan mengunduh invoice dari Dashboard Client.'
            : 'Anda dapat masuk ke Dashboard Client untuk memantau perkembangan pesanan ini.',
        ],
        details: [
          { label: 'Nomor Pesanan', value: result.order.orderNumber },
          { label: 'Jumlah Item', value: `${input.items.length} item` },
        ],
        cta: result.clientInfo.activationToken
          ? {
              label: 'Buat Password Akun Client',
              url: `${env.WEB_APP_URL}/set-password?token=${result.clientInfo.activationToken}`,
            }
          : {
              label: 'Masuk ke Dashboard Client',
              url: `${env.WEB_APP_URL}/login`,
            },
      }),
    });

    return c.json({ order: result.order }, 201);
  });

  return router;
}

export function createAdminOrderRoutes() {
  const router = new Hono<{ Variables: AppVariables }>();

  router.use('*', requireAuth, requireRole('ADMIN'), requireCompanyOwner);

  router.get('/dashboard/summary', async (c) => {
    const company = c.get('company')!;
    const companyOrders = await db
      .select({
        id: orders.id,
        status: orders.status,
        deadlineAt: orders.deadlineAt,
      })
      .from(orders)
      .where(eq(orders.companyId, company.id));

    let overdue = 0;
    let dueSoon = 0;
    let inProduction = 0;

    for (const order of companyOrders) {
      const bucket = classifyDeadline(order.deadlineAt, order.status);
      if (bucket === 'OVERDUE') overdue += 1;
      if (bucket === 'DUE_SOON') dueSoon += 1;
      if (order.status === 'IN_PRODUCTION') inProduction += 1;
    }

    const pendingPayments = await db
      .select({ id: orderPayments.id })
      .from(orderPayments)
      .where(
        and(eq(orderPayments.companyId, company.id), eq(orderPayments.status, 'PENDING')),
      );

    const openComplaints = await db
      .select({ id: orderComplaints.id })
      .from(orderComplaints)
      .where(
        and(eq(orderComplaints.companyId, company.id), eq(orderComplaints.status, 'OPEN')),
      );

    return c.json({
      overdue,
      dueSoon,
      inProduction,
      awaitingPaymentValidation: pendingPayments.length,
      openComplaints: openComplaints.length,
      totalOrders: companyOrders.length,
    });
  });

  router.get('/orders', async (c) => {
    const company = c.get('company')!;
    const statusFilter = c.req.query('status');
    const bucketFilter = c.req.query('deadlineBucket');

    const rows = await db
      .select({
        order: orders,
        clientName: companyClients.name,
        clientEmail: companyClients.email,
        institutionName: companyClients.institutionName,
      })
      .from(orders)
      .innerJoin(companyClients, eq(orders.clientId, companyClients.id))
      .where(eq(orders.companyId, company.id))
      .orderBy(asc(orders.deadlineAt), desc(orders.createdAt));

    const enriched = rows
      .map((row) => ({
        ...row.order,
        clientName: row.clientName,
        clientEmail: row.clientEmail,
        institutionName: row.institutionName,
        deadlineBucket: classifyDeadline(row.order.deadlineAt, row.order.status),
        remainingAmount: Math.max(0, row.order.totalAmount - row.order.paidAmount),
      }))
      .filter((row) => (statusFilter ? row.status === statusFilter : true))
      .filter((row) => (bucketFilter ? row.deadlineBucket === bucketFilter : true));

    return c.json({ orders: enriched });
  });

  router.post('/orders', zValidator('json', manualOrderSchema), async (c) => {
    const company = c.get('company')!;
    const user = c.get('user')!;
    const input = c.req.valid('json');

    const issueNow = Boolean(input.issueInvoiceNow && input.paymentScheme && input.deadlineAt);
    const pricing = issueNow
      ? calculateOrderTotals({
          items: input.items.map((item) => ({
            quantity: item.quantity,
            unitPrice: item.unitPrice,
          })),
          discountAmount: input.discountAmount,
          shippingCost: input.shippingCost,
          taxAmount: input.taxAmount,
          paymentScheme: input.paymentScheme!,
          dpAmount: input.dpAmount,
        })
      : null;

    const result = await db.transaction(async (tx) => {
      const clientInfo = await ensureClientAccount(tx, {
        companyId: company.id,
        name: input.clientName,
        email: input.clientEmail,
        phone: input.clientPhone,
        institutionName: input.institutionName,
        address: input.address,
      });

      const [order] = await tx
        .insert(orders)
        .values({
          companyId: company.id,
          clientId: clientInfo.clientId,
          orderNumber: buildOrderNumber(),
          source: 'MANUAL',
          status: issueNow ? 'AWAITING_PAYMENT' : 'REQUESTED',
          deadlineAt: input.deadlineAt ? new Date(input.deadlineAt) : null,
          notes: input.notes ?? null,
          subtotal: pricing?.subtotal ?? 0,
          discountAmount: issueNow ? input.discountAmount : 0,
          shippingCost: issueNow ? input.shippingCost : 0,
          taxAmount: issueNow ? input.taxAmount : 0,
          totalAmount: pricing?.totalAmount ?? 0,
          dpAmount: pricing?.dpAmount ?? 0,
          paymentPreference: input.paymentPreference ?? null,
          paymentScheme: issueNow ? input.paymentScheme! : null,
        })
        .returning();

      await tx.insert(orderItems).values(
        input.items.map((item, idx) => ({
          orderId: order.id,
          productType: item.productType,
          title: item.title,
          specification: item.specification,
          quantity: item.quantity,
          unitPrice: issueNow ? item.unitPrice : 0,
          lineTotal: pricing ? pricing.itemTotals[idx] : 0,
        })),
      );

      await tx.insert(orderStatusLogs).values({
        orderId: order.id,
        companyId: company.id,
        fromStatus: null,
        toStatus: order.status,
        actorUserId: user.id,
        note: 'Pesanan diinput manual oleh Admin',
      });

      return { order, clientInfo };
    });

    const invoiceAttachment = issueNow
      ? await buildOrderInvoiceAttachment(result.order.id)
      : null;

    await sendEmailSafe({
      to: input.clientEmail,
      subject: `[${company.name}] Pesanan Dibuat: ${result.order.orderNumber}`,
      html: renderEmailHtml({
        companyName: company.name,
        badge: { label: issueNow ? 'Invoice Terbit' : 'Pesanan Tercatat', tone: 'brand' },
        title: `Pesanan ${result.order.orderNumber}`,
        greeting: `Halo ${input.clientName},`,
        paragraphs: [
          `Pesanan Anda telah dicatat oleh tim ${company.name}.`,
          invoiceAttachment
            ? 'Invoice resmi dalam format PDF telah kami lampirkan pada email ini.'
            : 'Kami akan segera mengirimkan rincian harga dan invoice setelah pemeriksaan selesai.',
        ],
        details: [
          { label: 'Nomor Pesanan', value: result.order.orderNumber },
          ...(issueNow
            ? [
                {
                  label: 'Total Tagihan',
                  value: `Rp ${result.order.totalAmount.toLocaleString('id-ID')}`,
                },
                {
                  label: 'Deadline',
                  value: result.order.deadlineAt
                    ? result.order.deadlineAt.toISOString().slice(0, 10)
                    : '-',
                },
              ]
            : []),
        ],
        previews: invoiceAttachment
          ? [
              {
                kind: 'pdf',
                label: invoiceAttachment.filename,
                url: `${env.WEB_APP_URL}/client/orders/${result.order.id}`,
              },
            ]
          : undefined,
        cta: result.clientInfo.activationToken
          ? {
              label: 'Buat Password & Buka Pesanan',
              url: `${env.WEB_APP_URL}/set-password?token=${result.clientInfo.activationToken}`,
            }
          : {
              label: 'Buka Dashboard Client',
              url: `${env.WEB_APP_URL}/client/orders/${result.order.id}`,
            },
      }),
      attachments: invoiceAttachment ? [invoiceAttachment] : undefined,
    });

    return c.json({ order: result.order }, 201);
  });

  router.get('/orders/:orderId', async (c) => {
    const company = c.get('company')!;
    const orderId = c.req.param('orderId');

    const detail = await getOrderDetail(orderId);
    if (!detail || detail.order.companyId !== company.id) {
      return c.json({ error: 'Order not found' }, 404);
    }

    return c.json(detail);
  });

  router.post('/orders/:orderId/quote', zValidator('json', quoteOrderSchema), async (c) => {
    const company = c.get('company')!;
    const user = c.get('user')!;
    const orderId = c.req.param('orderId');
    const input = c.req.valid('json');

    const [existing] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.companyId, company.id)))
      .limit(1);

    if (!existing) {
      return c.json({ error: 'Order not found' }, 404);
    }

    const deadlineDate = new Date(input.deadlineAt);
    assertOrderTransition({
      from: existing.status,
      to: 'AWAITING_PAYMENT',
      paymentScheme: input.paymentScheme,
      totalAmount: 0,
      paidAmount: 0,
      deadlineAt: deadlineDate,
    });

    const pricing = calculateOrderTotals({
      items: input.items.map((item) => ({ quantity: item.quantity, unitPrice: item.unitPrice })),
      discountAmount: input.discountAmount,
      shippingCost: input.shippingCost,
      taxAmount: input.taxAmount,
      paymentScheme: input.paymentScheme,
      dpAmount: input.dpAmount,
    });

    const updated = await db.transaction(async (tx) => {
      await tx.delete(orderItems).where(eq(orderItems.orderId, existing.id));
      await tx.insert(orderItems).values(
        input.items.map((item, idx) => ({
          orderId: existing.id,
          productType: item.productType,
          title: item.title,
          specification: item.specification,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          lineTotal: pricing.itemTotals[idx],
        })),
      );

      const [order] = await tx
        .update(orders)
        .set({
          subtotal: pricing.subtotal,
          discountAmount: input.discountAmount,
          shippingCost: input.shippingCost,
          taxAmount: input.taxAmount,
          totalAmount: pricing.totalAmount,
          dpAmount: pricing.dpAmount,
          paymentScheme: input.paymentScheme,
          deadlineAt: deadlineDate,
          status: 'AWAITING_PAYMENT',
          updatedAt: new Date(),
        })
        .where(eq(orders.id, existing.id))
        .returning();

      await tx.insert(orderStatusLogs).values({
        orderId: existing.id,
        companyId: company.id,
        fromStatus: existing.status,
        toStatus: 'AWAITING_PAYMENT',
        actorUserId: user.id,
        note: input.note ?? 'Harga, skema pembayaran, dan deadline ditetapkan',
      });

      return order;
    });

    const [client] = await db
      .select()
      .from(companyClients)
      .where(eq(companyClients.id, existing.clientId))
      .limit(1);

    if (client) {
      const invoiceAttachment = await buildOrderInvoiceAttachment(updated.id);
      await sendEmailSafe({
        to: client.email,
        subject: `[${company.name}] Invoice Terbit: ${updated.orderNumber}`,
        html: renderEmailHtml({
          companyName: company.name,
          badge: { label: 'Menunggu Pembayaran', tone: 'warning' },
          title: `Invoice ${updated.orderNumber} Telah Terbit`,
          greeting: `Halo ${client.name},`,
          paragraphs: [
            'Harga, skema pembayaran, dan tanggal deadline produksi untuk pesanan Anda sudah ditetapkan.',
            'File invoice PDF resmi terlampir pada email ini. Silakan lakukan pembayaran dan unggah bukti transfer melalui Dashboard Client.',
          ],
          details: [
            { label: 'Nomor Invoice', value: updated.orderNumber },
            { label: 'Total Tagihan', value: `Rp ${updated.totalAmount.toLocaleString('id-ID')}` },
            {
              label: 'Skema Pembayaran',
              value:
                updated.paymentScheme === 'DP'
                  ? `DP (Rp ${updated.dpAmount.toLocaleString('id-ID')})`
                  : 'Bayar Lunas',
            },
            { label: 'Deadline Produksi', value: deadlineDate.toISOString().slice(0, 10) },
          ],
          previews: invoiceAttachment
            ? [
                {
                  kind: 'pdf',
                  label: invoiceAttachment.filename,
                  url: `${env.WEB_APP_URL}/client/orders/${updated.id}`,
                },
              ]
            : undefined,
          cta: {
            label: 'Lihat Invoice & Upload Bukti Bayar',
            url: `${env.WEB_APP_URL}/client/orders/${updated.id}`,
          },
        }),
        attachments: invoiceAttachment ? [invoiceAttachment] : undefined,
      });
    }

    return c.json({ order: updated });
  });

  router.post('/orders/:orderId/status', zValidator('json', statusUpdateSchema), async (c) => {
    const company = c.get('company')!;
    const user = c.get('user')!;
    const orderId = c.req.param('orderId');
    const input = c.req.valid('json');

    const [existing] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.companyId, company.id)))
      .limit(1);

    if (!existing) {
      return c.json({ error: 'Order not found' }, 404);
    }

    if (input.status === 'CANCELLED' && !input.note?.trim()) {
      return c.json({ error: 'Alasan pembatalan wajib diisi' }, 400);
    }

    assertOrderTransition({
      from: existing.status,
      to: input.status,
      paymentScheme: existing.paymentScheme,
      totalAmount: existing.totalAmount,
      paidAmount: existing.paidAmount,
      deadlineAt: existing.deadlineAt,
    });

    const [updated] = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(orders)
        .set({
          status: input.status,
          finishedProofUrl:
            input.status === 'READY_TO_SHIP' && input.finishedProofUrl
              ? input.finishedProofUrl
              : existing.finishedProofUrl,
          shippedAt: input.status === 'IN_TRANSIT' ? new Date() : existing.shippedAt,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, existing.id))
        .returning();

      await tx.insert(orderStatusLogs).values({
        orderId: existing.id,
        companyId: company.id,
        fromStatus: existing.status,
        toStatus: input.status,
        actorUserId: user.id,
        note: input.note ?? null,
      });

      return [row];
    });

    const [client] = await db
      .select()
      .from(companyClients)
      .where(eq(companyClients.id, existing.clientId))
      .limit(1);

    if (client) {
      const remaining = Math.max(0, updated.totalAmount - updated.paidAmount);
      const invoiceAttachment = await buildOrderInvoiceAttachment(updated.id);
      const previews: Array<{ kind: 'image' | 'pdf'; label: string; url: string }> = [];

      if (updated.finishedProofUrl && (input.status === 'READY_TO_SHIP' || input.status === 'IN_TRANSIT')) {
        previews.push({
          kind: 'image',
          label: 'Foto Bukti Barang Selesai',
          url: updated.finishedProofUrl,
        });
      }
      if (invoiceAttachment) {
        previews.push({
          kind: 'pdf',
          label: invoiceAttachment.filename,
          url: `${env.WEB_APP_URL}/client/orders/${updated.id}`,
        });
      }

      await sendEmailSafe({
        to: client.email,
        subject: `[${company.name}] Update Status ${updated.orderNumber}: ${updated.status}`,
        html: renderEmailHtml({
          companyName: company.name,
          badge: {
            label: updated.status,
            tone:
              updated.status === 'CANCELLED'
                ? 'danger'
                : updated.status === 'READY_TO_SHIP'
                  ? 'success'
                  : 'brand',
          },
          title: `Status Pesanan Diperbarui`,
          greeting: `Halo ${client.name},`,
          paragraphs: [
            `Status pesanan ${updated.orderNumber} kini berubah menjadi ${updated.status}.`,
            ...(input.status === 'READY_TO_SHIP' && remaining > 0
              ? [
                  `Mohon selesaikan pelunasan sebesar Rp ${remaining.toLocaleString('id-ID')} agar pesanan dapat segera dikirim.`,
                ]
              : []),
            ...(input.note ? [`Catatan: ${input.note}`] : []),
          ],
          details: [
            { label: 'Nomor Pesanan', value: updated.orderNumber },
            { label: 'Status Terbaru', value: updated.status },
            { label: 'Sisa Tagihan', value: `Rp ${remaining.toLocaleString('id-ID')}` },
          ],
          previews: previews.length > 0 ? previews : undefined,
          cta: {
            label: 'Buka Dashboard Client',
            url: `${env.WEB_APP_URL}/client/orders/${updated.id}`,
          },
        }),
        attachments: invoiceAttachment ? [invoiceAttachment] : undefined,
      });
    }

    return c.json({ order: updated });
  });

  return router;
}

export function createClientOrderRoutes() {
  const router = new Hono<{ Variables: AppVariables }>();

  router.use('*', requireAuth, requireRole('CLIENT'));

  router.get('/orders', async (c) => {
    const user = c.get('user')!;
    const rows = await db
      .select({
        order: orders,
        companyName: companies.name,
        companySlug: companies.slug,
      })
      .from(orders)
      .innerJoin(companyClients, eq(orders.clientId, companyClients.id))
      .innerJoin(companies, eq(orders.companyId, companies.id))
      .where(eq(companyClients.userId, user.id))
      .orderBy(desc(orders.createdAt));

    return c.json({
      orders: rows.map((row) => ({
        ...row.order,
        companyName: row.companyName,
        companySlug: row.companySlug,
        remainingAmount: Math.max(0, row.order.totalAmount - row.order.paidAmount),
      })),
    });
  });

  router.get('/orders/:orderId', async (c) => {
    const user = c.get('user')!;
    const orderId = c.req.param('orderId');

    const detail = await getOrderDetail(orderId);
    if (!detail || detail.client?.userId !== user.id) {
      return c.json({ error: 'Order not found' }, 404);
    }

    return c.json(detail);
  });

  router.post(
    '/orders/:orderId/confirm-delivery',
    zValidator('json', confirmDeliverySchema),
    async (c) => {
      const user = c.get('user')!;
      const orderId = c.req.param('orderId');
      const input = c.req.valid('json');

      const detail = await getOrderDetail(orderId);
      if (!detail || detail.client?.userId !== user.id) {
        return c.json({ error: 'Order not found' }, 404);
      }

      assertOrderTransition({
        from: detail.order.status,
        to: 'DELIVERED',
        paymentScheme: detail.order.paymentScheme,
        totalAmount: detail.order.totalAmount,
        paidAmount: detail.order.paidAmount,
        deadlineAt: detail.order.deadlineAt,
      });

      const [updated] = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(orders)
          .set({
            status: 'DELIVERED',
            deliveryProofUrl: input.deliveryProofUrl,
            deliveredAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(orders.id, detail.order.id))
          .returning();

        await tx.insert(orderStatusLogs).values({
          orderId: detail.order.id,
          companyId: detail.order.companyId,
          fromStatus: detail.order.status,
          toStatus: 'DELIVERED',
          actorUserId: user.id,
          note: input.note ?? 'Barang diterima & bukti diunggah client',
        });

        return [row];
      });

      return c.json({ order: updated });
    },
  );

  return router;
}
