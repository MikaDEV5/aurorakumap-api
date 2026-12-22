import { Hono } from 'hono';
import { setCookie, deleteCookie } from 'hono/cookie';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { db } from '../db/index.js';
import { adminInvites, passwordTokens, users } from '../db/schema.js';
import {
  SESSION_COOKIE_NAME,
  hashPassword,
  signSessionToken,
  verifyPassword,
} from '../lib/auth.js';
import { requireAuth } from '../middleware/auth.js';
import { env } from '../env.js';
import type { AppVariables } from '../app.js';

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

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

  router.post('/login', zValidator('json', loginSchema), async (c) => {
    const { email, password } = c.req.valid('json');
    const normalizedEmail = email.trim().toLowerCase();

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (!user) {
      return c.json({ error: 'Email atau password salah' }, 401);
    }

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      return c.json({ error: 'Email atau password salah' }, 401);
    }

    const token = await signSessionToken({
      userId: user.id,
      role: user.role,
      email: user.email,
      name: user.name,
    });

    setCookie(c, SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });

    return c.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  });

  router.post('/logout', (c) => {
    deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
    return c.json({ ok: true });
  });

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
          passwordHash,
          role: 'ADMIN',
          isActive: true,
        })
        .returning({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role,
        });

      await tx
        .update(adminInvites)
        .set({ usedAt: now })
        .where(eq(adminInvites.id, invite.id));

      return user;
    });

    const sessionToken = await signSessionToken({
      userId: createdUser.id,
      role: createdUser.role,
      email: createdUser.email,
      name: createdUser.name,
    });

    setCookie(c, SESSION_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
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
        .set({ passwordHash, isActive: true })
        .where(eq(users.id, record.userId));

      await tx
        .update(passwordTokens)
        .set({ usedAt: now })
        .where(eq(passwordTokens.id, record.id));
    });

    return c.json({ ok: true });
  });

  return router;
}
