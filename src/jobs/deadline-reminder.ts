import { inArray, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { companies, notifications, orders, users } from '../db/schema.js';
import { classifyDeadline } from '../domain/order-state.js';
import { sendEmailSafe, type Mailer } from '../lib/email.js';
import { renderEmailHtml } from '../lib/email-templates.js';
import { env } from '../env.js';

export async function runDeadlineReminders(
  now: Date = new Date(),
  mailer?: Mailer,
): Promise<{ notifiedCompanies: number; flaggedOrders: number }> {
  const activeOrders = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      companyId: orders.companyId,
      status: orders.status,
      deadlineAt: orders.deadlineAt,
    })
    .from(orders)
    .where(inArray(orders.status, ['REQUESTED', 'AWAITING_PAYMENT', 'IN_PRODUCTION']));

  const grouped = new Map<
    string,
    { overdue: typeof activeOrders; dueSoon: typeof activeOrders }
  >();

  let flaggedOrders = 0;

  for (const order of activeOrders) {
    const bucket = classifyDeadline(order.deadlineAt, order.status, now);
    if (bucket !== 'OVERDUE' && bucket !== 'DUE_SOON') continue;

    flaggedOrders += 1;
    const entry = grouped.get(order.companyId) ?? { overdue: [], dueSoon: [] };
    if (bucket === 'OVERDUE') entry.overdue.push(order);
    else entry.dueSoon.push(order);
    grouped.set(order.companyId, entry);
  }

  for (const [companyId, entry] of grouped.entries()) {
    const [company] = await db
      .select()
      .from(companies)
      .where(eq(companies.id, companyId))
      .limit(1);
    if (!company) continue;

    const [owner] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, company.ownerId))
      .limit(1);

    if (entry.overdue.length > 0) {
      await db.insert(notifications).values({
        companyId,
        userId: company.ownerId,
        type: 'DEADLINE_OVERDUE',
        title: `${entry.overdue.length} pesanan melewati deadline`,
        message: entry.overdue.map((o) => o.orderNumber).join(', '),
      });
    }

    if (entry.dueSoon.length > 0) {
      await db.insert(notifications).values({
        companyId,
        userId: company.ownerId,
        type: 'DEADLINE_SOON',
        title: `${entry.dueSoon.length} pesanan mendekati deadline (H-3)`,
        message: entry.dueSoon.map((o) => o.orderNumber).join(', '),
      });
    }

    const recipient = company.email ?? owner?.email;
    if (recipient) {
      await sendEmailSafe(
        {
          to: recipient,
          subject: `[${company.name}] Ringkasan Deadline: ${entry.overdue.length} Terlambat, ${entry.dueSoon.length} Mendekati`,
          html: renderEmailHtml({
            companyName: company.name,
            badge: {
              label: entry.overdue.length > 0 ? 'Perlu Tindakan Segera' : 'Pengingat Deadline',
              tone: entry.overdue.length > 0 ? 'danger' : 'warning',
            },
            title: 'Ringkasan Deadline Harian',
            paragraphs: [
              'Berikut daftar pesanan yang sudah melewati jatuh tempo atau mendekati deadline (H-3) untuk segera diprioritaskan.',
            ],
            details: [
              {
                label: `Terlambat (${entry.overdue.length})`,
                value: entry.overdue.map((o) => o.orderNumber).join(', ') || '-',
              },
              {
                label: `Mendekati H-3 (${entry.dueSoon.length})`,
                value: entry.dueSoon.map((o) => o.orderNumber).join(', ') || '-',
              },
            ],
            cta: {
              label: 'Buka Dashboard Admin',
              url: `${env.WEB_APP_URL}/admin`,
            },
          }),
        },
        mailer,
      );
    }
  }

  return { notifiedCompanies: grouped.size, flaggedOrders };
}
