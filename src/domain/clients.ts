import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Database } from '../db/index.js';
import { accounts, companyClients, passwordTokens, users } from '../db/schema.js';
import { hashPassword } from '../lib/auth.js';

export type EnsureClientInput = {
  companyId: string;
  name: string;
  email: string;
  phone?: string | null;
  institutionName?: string | null;
  address?: string | null;
};

export type EnsureClientResult = {
  clientId: string;
  userId: string;
  isNewUser: boolean;
  activationToken?: string;
};

type DbExecutor = Pick<Database, 'select' | 'insert' | 'update'>;

export async function ensureClientAccount(
  tx: DbExecutor,
  input: EnsureClientInput,
): Promise<EnsureClientResult> {
  const normalizedEmail = input.email.trim().toLowerCase();

  let [user] = await tx
    .select()
    .from(users)
    .where(eq(users.email, normalizedEmail))
    .limit(1);

  let isNewUser = false;
  let activationToken: string | undefined;

  if (!user) {
    isNewUser = true;
    const randomPassword = crypto.randomBytes(24).toString('hex');
    const passwordHash = await hashPassword(randomPassword);

    [user] = await tx
      .insert(users)
      .values({
        name: input.name.trim(),
        email: normalizedEmail,
        emailVerified: false,
        role: 'CLIENT',
        isActive: false,
      })
      .returning();

    await tx.insert(accounts).values({
      accountId: user.id,
      providerId: 'credential',
      userId: user.id,
      password: passwordHash,
    });

    activationToken = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await tx.insert(passwordTokens).values({
      userId: user.id,
      token: activationToken,
      expiresAt,
    });
  }

  let [client] = await tx
    .select()
    .from(companyClients)
    .where(
      and(
        eq(companyClients.companyId, input.companyId),
        eq(companyClients.email, normalizedEmail),
      ),
    )
    .limit(1);

  if (!client) {
    [client] = await tx
      .insert(companyClients)
      .values({
        companyId: input.companyId,
        userId: user.id,
        name: input.name.trim(),
        email: normalizedEmail,
        phone: input.phone ?? null,
        institutionName: input.institutionName ?? null,
        address: input.address ?? null,
      })
      .returning();
  } else {
    [client] = await tx
      .update(companyClients)
      .set({
        name: input.name.trim(),
        phone: input.phone ?? client.phone,
        institutionName: input.institutionName ?? client.institutionName,
        address: input.address ?? client.address,
      })
      .where(eq(companyClients.id, client.id))
      .returning();
  }

  return {
    clientId: client.id,
    userId: user.id,
    isNewUser,
    activationToken,
  };
}
