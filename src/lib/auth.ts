import { hashPassword as betterAuthHashPassword, verifyPassword as betterAuthVerifyPassword } from 'better-auth/crypto';

export async function hashPassword(plain: string): Promise<string> {
  return betterAuthHashPassword(plain);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return betterAuthVerifyPassword({ password: plain, hash });
}
