import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { UserSchema, type User } from '../../../../packages/contract/src/index.ts';
import type { AppConfig } from '../config.ts';
import type { StoredUser } from '../db/index.ts';

const BCRYPT_ROUNDS = 12;
const JWT_EXPIRY = '7d';

export function resolveJwtSecret(config: Pick<AppConfig, 'JWT_SECRET' | 'NODE_ENV'>): string {
  const secret = config.JWT_SECRET?.trim();
  if (secret && secret.length >= 16) {
    return secret;
  }
  if (config.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be configured in production (min 16 characters).');
  }
  console.warn(
    '[krikbuzz] JWT_SECRET not set; using an ephemeral process secret for development.',
  );
  return crypto.randomBytes(32).toString('hex');
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function toPublicUser(u: StoredUser): User {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
  };
}

export function signAuthToken(user: User, secret: string): string {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    },
    secret,
    { expiresIn: JWT_EXPIRY },
  );
}

export function verifyAuthToken(token: string, secret: string): User | null {
  try {
    const decoded = jwt.verify(token, secret);
    if (!decoded || typeof decoded !== 'object') return null;
    const candidate = {
      id: (decoded as { sub?: unknown }).sub,
      email: (decoded as { email?: unknown }).email,
      name: (decoded as { name?: unknown }).name,
      role: (decoded as { role?: unknown }).role,
    };
    const parsed = UserSchema.safeParse(candidate);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
