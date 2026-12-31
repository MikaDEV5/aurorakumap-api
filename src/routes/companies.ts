import { cloudinaryUrlSchema } from '../lib/security.js';
import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { companies } from '../db/schema.js';
import { requireAuth, requireRole, requireCompanyOwner } from '../middleware/auth.js';
import type { AppVariables } from '../app.js';

const slugRegex = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const createCompanySchema = z.object({
  name: z.string().min(2).max(120),
  slug: z.string().min(2).max(80).regex(slugRegex, 'Slug hanya boleh huruf kecil, angka, dan tanda hubung'),
  logoUrl: cloudinaryUrlSchema.optional().nullable(),
  address: z.string().max(500).optional().nullable(),
  phone: z.string().max(40).optional().nullable(),
  email: z.string().email().optional().nullable(),
  bankName: z.string().max(80).optional().nullable(),
  bankAccountNumber: z.string().max(60).optional().nullable(),
  bankAccountHolder: z.string().max(120).optional().nullable(),
  landingDescription: z.string().max(2000).optional().nullable(),
});

const updateCompanySchema = createCompanySchema.partial();

export function createCompanyRoutes() {
  const router = new Hono<{ Variables: AppVariables }>();

  router.use('*', requireAuth, requireRole('ADMIN'));

  router.get('/', async (c) => {
    const user = c.get('user')!;
    const rows = await db
      .select()
      .from(companies)
      .where(eq(companies.ownerId, user.id));
    return c.json({ companies: rows });
  });

  router.post('/', zValidator('json', createCompanySchema), async (c) => {
    const user = c.get('user')!;
    const data = c.req.valid('json');

    const [existing] = await db
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.slug, data.slug))
      .limit(1);

    if (existing) {
      return c.json({ error: 'Slug perusahaan sudah digunakan' }, 409);
    }

    const [created] = await db
      .insert(companies)
      .values({
        ownerId: user.id,
        name: data.name,
        slug: data.slug,
        logoUrl: data.logoUrl ?? null,
        address: data.address ?? null,
        phone: data.phone ?? null,
        email: data.email ?? null,
        bankName: data.bankName ?? null,
        bankAccountNumber: data.bankAccountNumber ?? null,
        bankAccountHolder: data.bankAccountHolder ?? null,
        landingDescription: data.landingDescription ?? null,
      })
      .returning();

    return c.json({ company: created }, 201);
  });

  router.patch(
    '/:companyId',
    requireCompanyOwner,
    zValidator('json', updateCompanySchema),
    async (c) => {
      const companyId = c.req.param('companyId');
      const data = c.req.valid('json');

      if (data.slug) {
        const [existing] = await db
          .select({ id: companies.id })
          .from(companies)
          .where(eq(companies.slug, data.slug))
          .limit(1);
        if (existing && existing.id !== companyId) {
          return c.json({ error: 'Slug perusahaan sudah digunakan' }, 409);
        }
      }

      const [updated] = await db
        .update(companies)
        .set(data)
        .where(eq(companies.id, companyId))
        .returning();

      return c.json({ company: updated });
    },
  );

  router.delete('/:companyId', requireCompanyOwner, async (c) => {
    const companyId = c.req.param('companyId');
    await db.delete(companies).where(eq(companies.id, companyId));
    return c.json({ ok: true, deletedId: companyId });
  });

  return router;
}

export function createPublicCompanyRoutes() {
  const router = new Hono<{ Variables: AppVariables }>();

  router.get('/:slug', async (c) => {
    const slug = c.req.param('slug').trim().toLowerCase();
    const [company] = await db
      .select({
        id: companies.id,
        name: companies.name,
        slug: companies.slug,
        logoUrl: companies.logoUrl,
        address: companies.address,
        phone: companies.phone,
        email: companies.email,
        landingDescription: companies.landingDescription,
      })
      .from(companies)
      .where(eq(companies.slug, slug))
      .limit(1);

    if (!company) {
      return c.json({ error: 'Perusahaan tidak ditemukan' }, 404);
    }

    return c.json({ company });
  });

  return router;
}
