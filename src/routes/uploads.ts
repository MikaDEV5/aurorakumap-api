import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { companies } from '../db/schema.js';
import { createSignedUploadParams } from '../lib/cloudinary.js';
import { requireAuth } from '../middleware/auth.js';
import type { AppVariables } from '../app.js';

const signatureSchema = z.object({
  companyId: z.string().uuid(),
  category: z.enum(['payments', 'finished', 'delivery', 'complaints', 'logos']),
});

export function createUploadRoutes() {
  const router = new Hono<{ Variables: AppVariables }>();

  router.use('*', requireAuth);

  router.post('/signature', zValidator('json', signatureSchema), async (c) => {
    const user = c.get('user')!;
    const { companyId, category } = c.req.valid('json');

    if (user.role === 'ADMIN') {
      const [company] = await db
        .select({ ownerId: companies.ownerId })
        .from(companies)
        .where(eq(companies.id, companyId))
        .limit(1);

      if (!company) {
        return c.json({ error: 'Company not found' }, 404);
      }
      if (company.ownerId !== user.id) {
        return c.json({ error: 'Forbidden' }, 403);
      }
    } else if (category === 'finished' || category === 'logos') {
      return c.json({ error: 'Forbidden' }, 403);
    }

    const params = createSignedUploadParams({ companyId, category });
    return c.json(params);
  });

  return router;
}
