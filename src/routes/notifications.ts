import { Hono } from 'hono';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { notifications } from '../db/schema.js';
import { requireAuth, requireRole, requireCompanyOwner } from '../middleware/auth.js';
import type { AppVariables } from '../app.js';

export function createNotificationRoutes() {
  const router = new Hono<{ Variables: AppVariables }>();

  router.use('*', requireAuth, requireRole('ADMIN'), requireCompanyOwner);

  router.get('/notifications', async (c) => {
    const company = c.get('company')!;
    const user = c.get('user')!;

    const rows = await db
      .select()
      .from(notifications)
      .where(
        and(eq(notifications.companyId, company.id), eq(notifications.userId, user.id)),
      )
      .orderBy(desc(notifications.createdAt))
      .limit(50);

    return c.json({ notifications: rows });
  });

  router.patch('/notifications/:id/read', async (c) => {
    const company = c.get('company')!;
    const user = c.get('user')!;
    const id = c.req.param('id');

    const [updated] = await db
      .update(notifications)
      .set({ isRead: true })
      .where(
        and(
          eq(notifications.id, id),
          eq(notifications.companyId, company.id),
          eq(notifications.userId, user.id),
        ),
      )
      .returning();

    if (!updated) {
      return c.json({ error: 'Notification not found' }, 404);
    }

    return c.json({ notification: updated });
  });

  return router;
}
