import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { db, pool } from './index.js';
import { accounts, users } from './schema.js';
import { hashPassword } from '../lib/auth.js';

async function seed() {
  const email = (process.env.INITIAL_ADMIN_EMAIL ?? 'admin@arqisya.id').toLowerCase().trim();
  const name = process.env.INITIAL_ADMIN_NAME ?? 'Owner Arqisya';
  const password = process.env.INITIAL_ADMIN_PASSWORD ?? 'ChangeMe123!';

  const existing = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (existing.length > 0) {
    console.log(`Admin user already exists: ${email}`);
    return;
  }

  const passwordHash = await hashPassword(password);
  await db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({
        name,
        email,
        emailVerified: true,
        role: 'ADMIN',
        isActive: true,
      })
      .returning();

    await tx.insert(accounts).values({
      accountId: user.id,
      providerId: 'credential',
      userId: user.id,
      password: passwordHash,
    });
  });

  console.log(`Seeded initial admin user: ${email}`);
}

seed()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await pool.end();
  });
