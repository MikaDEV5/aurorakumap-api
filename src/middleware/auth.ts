import type { MiddlewareHandler } from 'hono';
import { eq } from 'drizzle-orm';
import { db as defaultDb, type Database } from '../db/index.js';
import { companies, type UserRole } from '../db/schema.js';
import { auth } from '../lib/better-auth.js';
import type { AppVariables } from '../app.js';

type Env = { Variables: AppVariables };

export const requireAuth: MiddlewareHandler<Env> = async (c, next) => {
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session?.user) {
    return c.json({ error: 'Unauthorized' }, 401);
  }

  const role = (session.user as { role?: string }).role;
  c.set('user', {
    id: session.user.id,
    role: role === 'ADMIN' ? 'ADMIN' : 'CLIENT',
    email: session.user.email,
    name: session.user.name,
  });

  await next();
};

export function requireRole(role: UserRole): MiddlewareHandler<Env> {
  return async (c, next) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    if (user.role !== role) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    await next();
  };
}

export function createRequireCompanyOwner(database: Database = defaultDb): MiddlewareHandler<Env> {
  return async (c, next) => {
    const user = c.get('user');
    if (!user || user.role !== 'ADMIN') {
      return c.json({ error: 'Forbidden' }, 403);
    }

    const companyId = c.req.param('companyId') || c.req.header('X-Company-Id');
    if (!companyId) {
      return c.json({ error: 'Company ID is required' }, 400);
    }

    const [company] = await database
      .select({
        id: companies.id,
        ownerId: companies.ownerId,
        name: companies.name,
        slug: companies.slug,
        email: companies.email,
      })
      .from(companies)
      .where(eq(companies.id, companyId))
      .limit(1);

    if (!company) {
      return c.json({ error: 'Company not found' }, 404);
    }

    if (company.ownerId !== user.id) {
      return c.json({ error: 'Forbidden: cross-tenant access denied' }, 403);
    }

    c.set('company', company);
    await next();
  };
}

export const requireCompanyOwner = createRequireCompanyOwner();
