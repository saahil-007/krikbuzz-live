import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { UserSchema, type User } from '../../../../packages/contract/src/index.ts';
import type { RedisCommandClient } from '../bus/redis.ts';
import type { AppConfig } from '../config.ts';
import type { StoredUser } from '../db/index.ts';

const BCRYPT_ROUNDS = 12;
const JWT_EXPIRY = '7d';
const DEFAULT_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface VerifiedTokenDetails {
  user: User;
  jti?: string;
  exp?: number;
}

export class TokenRevocationStore {
  private readonly revoked = new Map<string, number>();
  private readonly redisClient?: RedisCommandClient;
  private readonly maxEntries: number;

  constructor(redisClient?: RedisCommandClient | null, maxEntries = 10_000) {
    this.redisClient = redisClient ?? undefined;
    this.maxEntries = maxEntries;
  }

  async revoke(jti: string, expSeconds?: number): Promise<void> {
    if (!jti) return;
    const now = Date.now();
    const expMs = typeof expSeconds === 'number' ? expSeconds * 1000 : now + DEFAULT_TOKEN_TTL_MS;
    const ttlMs = Math.max(1000, expMs - now);

    if (this.revoked.size >= this.maxEntries) {
      for (const [k, expiry] of this.revoked) {
        if (expiry <= now) this.revoked.delete(k);
      }
      while (this.revoked.size >= this.maxEntries) {
        const oldest = this.revoked.keys().next().value;
        if (oldest === undefined) break;
        this.revoked.delete(oldest);
      }
    }
    this.revoked.set(jti, expMs);

    if (this.redisClient) {
      try {
        await this.redisClient.set(`krikbuzz:revoked:${jti}`, '1', ttlMs);
      } catch {
        // Non-fatal fallback to local set
      }
    }
  }

  async isRevoked(jti: string): Promise<boolean> {
    if (!jti) return false;
    const now = Date.now();
    const localExp = this.revoked.get(jti);
    if (localExp !== undefined) {
      if (localExp > now) return true;
      this.revoked.delete(jti);
    }
    if (this.redisClient) {
      try {
        const val = await this.redisClient.get(`krikbuzz:revoked:${jti}`);
        if (val === '1') {
          this.revoked.set(jti, now + DEFAULT_TOKEN_TTL_MS);
          return true;
        }
      } catch {
        // Ignore transient Redis error
      }
    }
    return false;
  }
}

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
      jti: crypto.randomUUID(),
    },
    secret,
    { algorithm: 'HS256', expiresIn: JWT_EXPIRY },
  );
}

export function verifyAuthTokenDetails(token: string, secret: string): VerifiedTokenDetails | null {
  try {
    const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
    if (!decoded || typeof decoded !== 'object') return null;
    const obj = decoded as {
      sub?: unknown;
      email?: unknown;
      name?: unknown;
      role?: unknown;
      jti?: unknown;
      exp?: unknown;
    };
    const parsed = UserSchema.safeParse({
      id: obj.sub,
      email: obj.email,
      name: obj.name,
      role: obj.role,
    });
    if (!parsed.success) return null;
    return {
      user: parsed.data,
      jti: typeof obj.jti === 'string' ? obj.jti : undefined,
      exp: typeof obj.exp === 'number' ? obj.exp : undefined,
    };
  } catch {
    return null;
  }
}

export function verifyAuthToken(token: string, secret: string): User | null {
  return verifyAuthTokenDetails(token, secret)?.user ?? null;
}

