import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { db } from '../db/index.js';
import { accounts, adminInvites, passwordTokens, users } from '../db/schema.js';
import { hashPassword } from '../lib/auth.js';
import { requireAuth } from '../middleware/auth.js';
import type { AppVariables } from '../app.js';

const acceptInviteSchema = z.object({
  token: z.string().min(16),
  name: z.string().min(2).max(120),
  password: z.string().min(8).max(128),
});

const setPasswordSchema = z.object({
  token: z.string().min(16),
  password: z.string().min(8).max(128),
});

export function createAuthRoutes() {
  const router = new Hono<{ Variables: AppVariables }>();

  router.get('/me', requireAuth, (c) => {
    return c.json({ user: c.get('user') });
  });

  router.post('/accept-invite', zValidator('json', acceptInviteSchema), async (c) => {
    const { token, name, password } = c.req.valid('json');
    const now = new Date();

    const [invite] = await db
      .select()
      .from(adminInvites)
      .where(
        and(
          eq(adminInvites.token, token),
          isNull(adminInvites.usedAt),
          gt(adminInvites.expiresAt, now),
        ),
      )
      .limit(1);

    if (!invite) {
      return c.json({ error: 'Token undangan tidak valid atau sudah kedaluwarsa' }, 400);
    }

    const normalizedEmail = invite.email.trim().toLowerCase();
    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (existing) {
      return c.json({ error: 'Email sudah terdaftar' }, 409);
    }

    const passwordHash = await hashPassword(password);

    const createdUser = await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          name: name.trim(),
          email: normalizedEmail,
          emailVerified: true,
          role: 'ADMIN',
          isActive: true,
        })
        .returning({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role,
        });

      await tx.insert(accounts).values({
        accountId: user.id,
        providerId: 'credential',
        userId: user.id,
        password: passwordHash,
      });

      await tx
        .update(adminInvites)
        .set({ usedAt: now })
        .where(eq(adminInvites.id, invite.id));

      return user;
    });

    return c.json({ user: createdUser }, 201);
  });

  router.post('/set-password', zValidator('json', setPasswordSchema), async (c) => {
    const { token, password } = c.req.valid('json');
    const now = new Date();

    const [record] = await db
      .select()
      .from(passwordTokens)
      .where(
        and(
          eq(passwordTokens.token, token),
          isNull(passwordTokens.usedAt),
          gt(passwordTokens.expiresAt, now),
        ),
      )
      .limit(1);

    if (!record) {
      return c.json({ error: 'Token aktivasi tidak valid atau sudah kedaluwarsa' }, 400);
    }

    const passwordHash = await hashPassword(password);

    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ isActive: true, emailVerified: true, updatedAt: now })
        .where(eq(users.id, record.userId));

      const [existingAccount] = await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(
          and(
            eq(accounts.userId, record.userId),
            eq(accounts.providerId, 'credential'),
          ),
        )
        .limit(1);

      if (existingAccount) {
        await tx
          .update(accounts)
          .set({ password: passwordHash, updatedAt: now })
          .where(eq(accounts.id, existingAccount.id));
      } else {
        await tx.insert(accounts).values({
          accountId: record.userId,
          providerId: 'credential',
          userId: record.userId,
          password: passwordHash,
        });
      }

      await tx
        .update(passwordTokens)
        .set({ usedAt: now })
        .where(eq(passwordTokens.id, record.id));
    });

    return c.json({ ok: true });
  });

  return router;
}
