import { cloudinaryUrlSchema } from '../lib/security.js';
import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import {
  companies,
  companyClients,
  complaintAttachments,
  notifications,
  orderComplaints,
  orderStatusLogs,
  orders,
  users,
} from '../db/schema.js';
import { assertOrderTransition } from '../domain/order-state.js';
import { sendEmailSafe } from '../lib/email.js';
import { renderEmailHtml } from '../lib/email-templates.js';
import { requireAuth, requireRole, requireCompanyOwner } from '../middleware/auth.js';
import { env } from '../env.js';
import type { AppVariables } from '../app.js';

const createComplaintSchema = z.object({
  description: z.string().min(5).max(2000),
  imageUrls: z.array(cloudinaryUrlSchema).max(5).optional().default([]),
});

const resolveComplaintSchema = z.object({
  status: z.enum(['IN_REVIEW', 'RESOLVED', 'REJECTED']),
  resolutionNote: z.string().min(3).max(1000),
});

export function createClientComplaintRoutes() {
  const router = new Hono<{ Variables: AppVariables }>();

  router.use('*', requireAuth, requireRole('CLIENT'));

  router.post(
    '/orders/:orderId/complaints',
    zValidator('json', createComplaintSchema),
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

      assertOrderTransition({
        from: row.order.status,
        to: 'COMPLAINED',
        paymentScheme: row.order.paymentScheme,
        totalAmount: row.order.totalAmount,
        paidAmount: row.order.paidAmount,
        deadlineAt: row.order.deadlineAt,
      });

      const complaint = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(orderComplaints)
          .values({
            orderId: row.order.id,
            companyId: row.order.companyId,
            description: input.description,
            status: 'OPEN',
          })
          .returning();

        if (input.imageUrls.length > 0) {
          await tx.insert(complaintAttachments).values(
            input.imageUrls.map((imageUrl) => ({
              complaintId: created.id,
              imageUrl,
            })),
          );
        }

        await tx
          .update(orders)
          .set({ status: 'COMPLAINED', updatedAt: new Date() })
          .where(eq(orders.id, row.order.id));

        await tx.insert(orderStatusLogs).values({
          orderId: row.order.id,
          companyId: row.order.companyId,
          fromStatus: row.order.status,
          toStatus: 'COMPLAINED',
          actorUserId: user.id,
          note: `Komplain diajukan: ${input.description.slice(0, 120)}`,
        });

        await tx.insert(notifications).values({
          companyId: row.order.companyId,
          userId: row.company.ownerId,
          type: 'COMPLAINT_CREATED',
          title: `Komplain baru: ${row.order.orderNumber}`,
          message: input.description.slice(0, 200),
        });

        return created;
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
          subject: `[${row.company.name}] Komplain Baru — ${row.order.orderNumber}`,
          html: renderEmailHtml({
            companyName: row.company.name,
            badge: { label: 'Komplain Baru', tone: 'danger' },
            title: `Komplain Pesanan ${row.order.orderNumber}`,
            paragraphs: [
              `${row.client.name} mengajukan komplain untuk pesanan ${row.order.orderNumber}.`,
              input.description,
            ],
            previews: input.imageUrls.map((url, idx) => ({
              kind: 'image' as const,
              label: `Foto Bukti Komplain ${idx + 1}`,
              url,
            })),
            cta: {
              label: 'Tindak Lanjuti di Dashboard Admin',
              url: `${env.WEB_APP_URL}/admin/orders/${row.order.id}`,
            },
          }),
        });
      }

      return c.json({ complaint }, 201);
    },
  );

  return router;
}

export function createAdminComplaintRoutes() {
  const router = new Hono<{ Variables: AppVariables }>();

  router.use('*', requireAuth, requireRole('ADMIN'), requireCompanyOwner);

  router.post(
    '/complaints/:complaintId/resolve',
    zValidator('json', resolveComplaintSchema),
    async (c) => {
      const company = c.get('company')!;
      const user = c.get('user')!;
      const complaintId = c.req.param('complaintId');
      const input = c.req.valid('json');

      const [complaint] = await db
        .select()
        .from(orderComplaints)
        .where(
          and(
            eq(orderComplaints.id, complaintId),
            eq(orderComplaints.companyId, company.id),
          ),
        )
        .limit(1);

      if (!complaint) {
        return c.json({ error: 'Complaint not found' }, 404);
      }

      const updated = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(orderComplaints)
          .set({
            status: input.status,
            resolutionNote: input.resolutionNote,
            resolvedAt: input.status === 'RESOLVED' || input.status === 'REJECTED' ? new Date() : null,
          })
          .where(eq(orderComplaints.id, complaint.id))
          .returning();

        if (input.status === 'RESOLVED' || input.status === 'REJECTED') {
          const [order] = await tx
            .select()
            .from(orders)
            .where(eq(orders.id, complaint.orderId))
            .limit(1);
          if (order && order.status === 'COMPLAINED') {
            await tx
              .update(orders)
              .set({ status: 'RESOLVED', updatedAt: new Date() })
              .where(eq(orders.id, order.id));
            await tx.insert(orderStatusLogs).values({
              orderId: order.id,
              companyId: company.id,
              fromStatus: order.status,
              toStatus: 'RESOLVED',
              actorUserId: user.id,
              note: `Komplain ${input.status}: ${input.resolutionNote}`,
            });
          }
        }

        return row;
      });

      const [order] = await db
        .select()
        .from(orders)
        .where(eq(orders.id, complaint.orderId))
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
          subject: `[${company.name}] Update Komplain — ${order.orderNumber}`,
          html: renderEmailHtml({
            companyName: company.name,
            badge: {
              label: input.status,
              tone: input.status === 'RESOLVED' ? 'success' : input.status === 'REJECTED' ? 'danger' : 'warning',
            },
            title: `Pembaruan Komplain ${order.orderNumber}`,
            greeting: `Halo ${client.name},`,
            paragraphs: [
              `Status komplain Anda untuk pesanan ${order.orderNumber} telah diperbarui.`,
              `Catatan penyelesaian: ${input.resolutionNote}`,
            ],
            cta: {
              label: 'Lihat Detail Pesanan',
              url: `${env.WEB_APP_URL}/client/orders/${order.id}`,
            },
          }),
        });
      }

      return c.json({ complaint: updated });
    },
  );

  return router;
}
