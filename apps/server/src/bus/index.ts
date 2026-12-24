import type { WsMessage } from '../../../../packages/contract/src/index.ts';

export type BusHandler = (msg: WsMessage) => void;

export interface MessageBus {
  publish(matchId: string, msg: WsMessage): Promise<void>;
  subscribe(matchId: string, handler: BusHandler): () => void;
  close(): Promise<void>;
}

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
