import { Redis } from 'ioredis';
import { WsMessageSchema, type WsMessage } from '../../../../packages/contract/src/index.ts';
import type { BusHandler, MessageBus } from './types.ts';

const CHANNEL_PREFIX = 'krikbuzz:match:';

export interface RedisPubSubClient {
  publish(channel: string, message: string): Promise<number>;
  subscribe(channel: string): Promise<unknown>;
  unsubscribe(channel: string): Promise<unknown>;
  on(event: 'message', listener: (channel: string, message: string) => void): unknown;
  quit(): Promise<unknown>;
}

export interface RedisCommandClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlMs: number): Promise<void>;
  zremrangebyscore(key: string, min: number, max: number): Promise<number>;
  zcard(key: string): Promise<number>;
  zadd(key: string, score: number, member: string): Promise<number>;
  zrangeWithScores(key: string, start: number, stop: number): Promise<string[]>;
  pexpire(key: string, ttlMs: number): Promise<number>;
  quit(): Promise<void>;
}

export function wrapIoRedisCommandClient(redis: Redis): RedisCommandClient {
  return {
    get: (key) => redis.get(key),
    set: async (key, value, ttlMs) => {
      await redis.set(key, value, 'PX', Math.max(1000, Math.round(ttlMs)));
    },
    zremrangebyscore: (key, min, max) => redis.zremrangebyscore(key, min, max),
    zcard: (key) => redis.zcard(key),
    zadd: (key, score, member) => redis.zadd(key, score, member),
    zrangeWithScores: (key, start, stop) => redis.zrange(key, start, stop, 'WITHSCORES'),
    pexpire: (key, ttlMs) => redis.pexpire(key, Math.max(1000, Math.round(ttlMs))),
    quit: async () => {
      await redis.quit();
    },
  };
}

export function createRedisCommandClient(redisUrl?: string): RedisCommandClient | null {
  const trimmed = redisUrl?.trim();
  if (!trimmed) return null;
  const client = new Redis(trimmed, {
    maxRetriesPerRequest: 2,
    lazyConnect: false,
  });
  client.on('error', (err) => {
    console.error('[redis-cmd] client error:', err.message);
  });
  return wrapIoRedisCommandClient(client);
}

export interface RedisBusOptions {
  pub?: RedisPubSubClient;
  sub?: RedisPubSubClient;
  redisUrl?: string;
}

/**
 * Multi-instance MessageBus backed by Redis pub/sub.
 * Each server instance owns one publisher connection and one subscriber connection
 * so broadcasts fan out cleanly across all horizontal instances (G1).
 */
export class RedisBus implements MessageBus {
  private readonly pub: RedisPubSubClient;
  private readonly sub: RedisPubSubClient;
  private readonly listeners = new Map<string, Set<BusHandler>>();
  private readonly channelToMatch = new Map<string, string>();
  private closed = false;

  constructor(opts: RedisBusOptions) {
    if (opts.pub && opts.sub) {
      this.pub = opts.pub;
      this.sub = opts.sub;
    } else if (opts.redisUrl) {
      const pubClient = new Redis(opts.redisUrl, {
        maxRetriesPerRequest: 3,
        lazyConnect: false,
      });
      const subClient = new Redis(opts.redisUrl, {
        maxRetriesPerRequest: 3,
        lazyConnect: false,
      });
      pubClient.on('error', (err) => {
        console.error('[redis-bus] pub error:', err.message);
      });
      subClient.on('error', (err) => {
        console.error('[redis-bus] sub error:', err.message);
      });
      this.pub = pubClient;
      this.sub = subClient;
    } else {
      throw new Error('RedisBus requires either redisUrl or { pub, sub } clients.');
    }

    this.sub.on('message', (channel: string, raw: string) => {
      this.handleIncoming(channel, raw);
    });
  }

  private channelFor(matchId: string): string {
    return `${CHANNEL_PREFIX}${matchId}`;
  }

  private handleIncoming(channel: string, raw: string): void {
    const matchId = this.channelToMatch.get(channel);
    if (!matchId) return;
    const set = this.listeners.get(matchId);
    if (!set || set.size === 0) return;

    let parsed: ReturnType<typeof WsMessageSchema.safeParse>;
    try {
      parsed = WsMessageSchema.safeParse(JSON.parse(raw));
    } catch {
      return;
    }
    if (!parsed.success) return;

    for (const handler of set) {
      handler(parsed.data);
    }
  }

  async publish(matchId: string, msg: WsMessage): Promise<void> {
    if (this.closed) return;
    const channel = this.channelFor(matchId);
    await this.pub.publish(channel, JSON.stringify(msg));
  }

  subscribe(matchId: string, handler: BusHandler): () => void {
    let set = this.listeners.get(matchId);
    const channel = this.channelFor(matchId);
    const isFirstListener = !set || set.size === 0;
    if (!set) {
      set = new Set();
      this.listeners.set(matchId, set);
    }
    set.add(handler);

    if (isFirstListener) {
      this.channelToMatch.set(channel, matchId);
      void this.sub.subscribe(channel).catch((err: unknown) => {
        console.error('[redis-bus] subscribe error:', err);
      });
    }

    return () => {
      const current = this.listeners.get(matchId);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.listeners.delete(matchId);
        this.channelToMatch.delete(channel);
        if (!this.closed) {
          void this.sub.unsubscribe(channel).catch(() => {});
        }
      }
    };
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.listeners.clear();
    this.channelToMatch.clear();
    await Promise.allSettled([this.pub.quit(), this.sub.quit()]);
  }
}
