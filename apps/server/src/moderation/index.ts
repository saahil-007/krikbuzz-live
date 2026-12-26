import crypto from 'node:crypto';
import type { RedisCommandClient } from '../bus/redis.ts';

export interface ModerationVerdict {
  allowed: boolean;
  flags: string[];
  reason?: string;
}

export interface LlmModerationClassifier {
  classify(text: string): Promise<{ abusive: boolean } | null>;
}

const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF\u2060\u00AD]/g;

const CHAR_SWAPS: Record<string, string> = {
  '@': 'a',
  '4': 'a',
  '3': 'e',
  '1': 'i',
  '!': 'i',
  '|': 'i',
  '0': 'o',
  '$': 's',
  '5': 's',
  '7': 't',
  '+': 't',
};

// Local blocklist covering English, Romanized Hinglish, and Hindi Devanagari abuse/slurs/threats.
const BLOCKED_TERMS_ALPHA: readonly string[] = [
  // English profanity / harassment / slurs / threats
  'fuck',
  'fucker',
  'fucking',
  'motherfucker',
  'shit',
  'bullshit',
  'bitch',
  'asshole',
  'bastard',
  'dickhead',
  'cunt',
  'whore',
  'slut',
  'faggot',
  'nigger',
  'nigga',
  'retard',
  'kys',
  'kill yourself',
  'rape',
  // Hinglish / Hindi Romanized abuse
  'madarchod',
  'maderchod',
  'bhenchod',
  'behenchod',
  'bhosdike',
  'bhosdi',
  'chutiya',
  'chutiye',
  'chutiyapa',
  'harami',
  'haramzada',
  'haramkhor',
  'gandu',
  'gaandu',
  'randi',
  'kamina',
  'kamine',
  'kutta',
  'kutte',
  'lodu',
  'laudu',
  'lavde',
  'laude',
  'ullu ka pattha',
  'teri maa ki',
  'maa ki chut',
];

const BLOCKED_DEVANAGARI: readonly string[] = [
  'मादरचोद',
  'बहनचोद',
  'भोसडीके',
  'चूतिया',
  'चुटिया',
  'हरामी',
  'हरामखोर',
  'गांडू',
  'रंडी',
  'कमीना',
  'लौड़े',
];

export function normalizeModerationText(input: string): {
  normalized: string;
  collapsed: string;
  compact: string;
  hash: string;
} {
  const nfkc = input.normalize('NFKC').toLowerCase().replace(ZERO_WIDTH_RE, '');

  let swapped = '';
  for (const ch of nfkc) {
    swapped += CHAR_SWAPS[ch] ?? ch;
  }

  // Collapse runs of 3+ identical chars down to 2, plus a single-char collapsed pass.
  const normalized = swapped.replace(/(.)\1{2,}/g, '$1$1').replace(/\s+/g, ' ').trim();
  const collapsed = swapped.replace(/(.)\1+/g, '$1').replace(/\s+/g, ' ').trim();
  const compact = collapsed.replace(/[^a-z\u0900-\u097f]/g, '');
  const hash = crypto.createHash('sha256').update(normalized).digest('hex');

  return { normalized, collapsed, compact, hash };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesBlockedLocal(forms: ReturnType<typeof normalizeModerationText>): boolean {
  for (const term of BLOCKED_DEVANAGARI) {
    if (
      forms.normalized.includes(term) ||
      forms.collapsed.includes(term) ||
      forms.compact.includes(term)
    ) {
      return true;
    }
  }

  for (const term of BLOCKED_TERMS_ALPHA) {
    const pattern = new RegExp(`(^|[^a-z])${escapeRegExp(term)}($|[^a-z])`, 'i');
    if (pattern.test(forms.normalized) || pattern.test(forms.collapsed)) {
      return true;
    }
    const termCompact = term.replace(/[^a-z]/g, '');
    if (termCompact.length >= 4 && forms.compact.includes(termCompact)) {
      return true;
    }
  }

  return false;
}

export class ChatModerator {
  private readonly cache = new Map<string, ModerationVerdict>();
  private readonly maxCacheEntries: number;
  private readonly llmClassifier?: LlmModerationClassifier;
  private readonly redisClient?: RedisCommandClient;

  constructor(
    llmClassifier?: LlmModerationClassifier,
    maxCacheEntries = 2000,
    redisClient?: RedisCommandClient | null,
  ) {
    this.llmClassifier = llmClassifier;
    this.maxCacheEntries = maxCacheEntries;
    this.redisClient = redisClient ?? undefined;
  }

  private rememberLocal(hash: string, verdict: ModerationVerdict): void {
    if (this.cache.has(hash)) {
      this.cache.delete(hash);
    } else if (this.cache.size >= this.maxCacheEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(hash, verdict);
  }

  private async remember(hash: string, verdict: ModerationVerdict): Promise<void> {
    this.rememberLocal(hash, verdict);
    if (this.redisClient) {
      try {
        await this.redisClient.set(
          `krikbuzz:mod:${hash}`,
          JSON.stringify(verdict),
          24 * 60 * 60 * 1000,
        );
      } catch {
        // Non-fatal cache write failure
      }
    }
  }

  async moderate(text: string): Promise<ModerationVerdict> {
    const forms = normalizeModerationText(text);

    // 1. In-memory LRU verdict cache
    const cached = this.cache.get(forms.hash);
    if (cached) {
      return cached;
    }

    // 2. Shared Redis verdict cache across instances
    if (this.redisClient) {
      try {
        const raw = await this.redisClient.get(`krikbuzz:mod:${forms.hash}`);
        if (raw) {
          const parsed = JSON.parse(raw) as ModerationVerdict;
          if (typeof parsed.allowed === 'boolean' && Array.isArray(parsed.flags)) {
            this.rememberLocal(forms.hash, parsed);
            return parsed;
          }
        }
      } catch {
        // Fall through to local/LLM moderation
      }
    }

    // 3. Local blocklist (English, Hindi, Hinglish)
    if (matchesBlockedLocal(forms)) {
      const verdict: ModerationVerdict = {
        allowed: false,
        flags: ['blocked_local'],
        reason: 'Not posted: that reads as abuse. Edit and try again.',
      };
      await this.remember(forms.hash, verdict);
      return verdict;
    }

    // 4. Optional LLM classifier (1.5 s timeout in caller/impl); fallback flags unreviewed
    if (this.llmClassifier) {
      try {
        const res = await this.llmClassifier.classify(text);
        if (res) {
          const verdict: ModerationVerdict = res.abusive
            ? {
                allowed: false,
                flags: ['blocked_ai'],
                reason: 'Not posted: that reads as abuse. Edit and try again.',
              }
            : { allowed: true, flags: [] };
          await this.remember(forms.hash, verdict);
          return verdict;
        }
      } catch {
        // Fallback cleanly to unreviewed
      }
    }

    const fallback: ModerationVerdict = {
      allowed: true,
      flags: ['unreviewed'],
    };
    await this.remember(forms.hash, fallback);
    return fallback;
  }
}

export class UserSlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;
  private readonly keyPrefix: string;
  private readonly redisClient?: RedisCommandClient;

  constructor(
    limit = 5,
    windowMs = 10_000,
    maxKeys = 5000,
    opts?: { redisClient?: RedisCommandClient | null; keyPrefix?: string },
  ) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
    this.redisClient = opts?.redisClient ?? undefined;
    this.keyPrefix = opts?.keyPrefix ?? 'krikbuzz:rl:';
  }

  private pruneExpired(cutoff: number): void {
    for (const [key, timestamps] of this.hits) {
      const active = timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) {
        this.hits.delete(key);
      } else {
        this.hits.set(key, active);
      }
    }
    while (this.hits.size >= this.maxKeys) {
      const oldestKey = this.hits.keys().next().value;
      if (oldestKey === undefined) break;
      this.hits.delete(oldestKey);
    }
  }

  /**
   * Checks whether `userId` may attempt a post right now.
   * PRD §5 M5: "Rejected messages count", so every attempt records a hit.
   */
  checkAndRecord(userId: string, now = Date.now()): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
    const cutoff = now - this.windowMs;
    if (!this.hits.has(userId) && this.hits.size >= this.maxKeys) {
      this.pruneExpired(cutoff);
    }
    const recent = (this.hits.get(userId) ?? []).filter((ts) => ts > cutoff);

    if (recent.length >= this.limit) {
      const oldest = recent[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      recent.push(now);
      this.hits.set(userId, recent);
      return { allowed: false, retryAfterSeconds };
    }

    recent.push(now);
    this.hits.set(userId, recent);
    return { allowed: true };
  }

  async checkAndRecordAsync(
    userId: string,
    now = Date.now(),
  ): Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }> {
    if (!this.redisClient) {
      return this.checkAndRecord(userId, now);
    }
    const key = `${this.keyPrefix}${userId}`;
    const cutoff = now - this.windowMs;
    try {
      await this.redisClient.zremrangebyscore(key, -Infinity, cutoff);
      const count = await this.redisClient.zcard(key);
      const member = `${now}:${crypto.randomUUID()}`;
      if (count >= this.limit) {
        const oldestPair = await this.redisClient.zrangeWithScores(key, 0, 0);
        const oldestScore = oldestPair.length >= 2 ? Number(oldestPair[1]) : now;
        await this.redisClient.zadd(key, now, member);
        await this.redisClient.pexpire(key, this.windowMs);
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((oldestScore + this.windowMs - now) / 1000),
        );
        return { allowed: false, retryAfterSeconds };
      }
      await this.redisClient.zadd(key, now, member);
      await this.redisClient.pexpire(key, this.windowMs);
      return { allowed: true };
    } catch {
      return this.checkAndRecord(userId, now);
    }
  }
}

