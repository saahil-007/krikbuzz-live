import type { WsMessage } from '../../../../packages/contract/src/index.ts';
import { RedisBus, createRedisCommandClient, type RedisCommandClient } from './redis.ts';
import type { BusHandler, MessageBus } from './types.ts';

export type { BusHandler, MessageBus } from './types.ts';
export {
  RedisBus,
  createRedisCommandClient,
  wrapIoRedisCommandClient,
  type RedisBusOptions,
  type RedisCommandClient,
  type RedisPubSubClient,
} from './redis.ts';

export class InMemoryBus implements MessageBus {
  private readonly listeners = new Map<string, Set<BusHandler>>();

  async publish(matchId: string, msg: WsMessage): Promise<void> {
    const set = this.listeners.get(matchId);
    if (!set || set.size === 0) return;
    for (const handler of set) {
      handler(msg);
    }
  }

  subscribe(matchId: string, handler: BusHandler): () => void {
    let set = this.listeners.get(matchId);
    if (!set) {
      set = new Set();
      this.listeners.set(matchId, set);
    }
    set.add(handler);
    return () => {
      const current = this.listeners.get(matchId);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.listeners.delete(matchId);
      }
    };
  }

  async close(): Promise<void> {
    this.listeners.clear();
  }
}

export function createMessageBus(redisUrl?: string): MessageBus {
  const trimmed = redisUrl?.trim();
  if (trimmed) {
    console.log('[krikbuzz] Using RedisBus for multi-instance pub/sub.');
    return new RedisBus({ redisUrl: trimmed });
  }
  return new InMemoryBus();
}
