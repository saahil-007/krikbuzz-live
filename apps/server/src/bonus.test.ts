import test from 'node:test';
import assert from 'node:assert/strict';
import type { BallEvent, WsMessage } from '../../../packages/contract/src/index.ts';
import { createMessageBus, RedisBus, type RedisPubSubClient } from './bus/index.ts';

function createFakeRedisNetwork() {
  const channels = new Map<string, Set<(channel: string, msg: string) => void>>();

  const makeClient = (): RedisPubSubClient => {
    const handlers = new Set<(channel: string, msg: string) => void>();
    const subscribed = new Set<string>();

    const dispatch = (channel: string, msg: string) => {
      for (const h of handlers) {
        h(channel, msg);
      }
    };

    return {
      async publish(channel: string, message: string): Promise<number> {
        const subs = channels.get(channel);
        if (!subs) return 0;
        let count = 0;
        for (const fn of subs) {
          fn(channel, message);
          count += 1;
        }
        return count;
      },
      async subscribe(channel: string): Promise<void> {
        if (subscribed.has(channel)) return;
        subscribed.add(channel);
        let set = channels.get(channel);
        if (!set) {
          set = new Set();
          channels.set(channel, set);
        }
        set.add(dispatch);
      },
      async unsubscribe(channel: string): Promise<void> {
        if (!subscribed.has(channel)) return;
        subscribed.delete(channel);
        const set = channels.get(channel);
        if (set) {
          set.delete(dispatch);
          if (set.size === 0) channels.delete(channel);
        }
      },
      on(_event: 'message', listener: (channel: string, message: string) => void) {
        handlers.add(listener);
      },
      async quit(): Promise<void> {
        for (const ch of Array.from(subscribed)) {
          await this.unsubscribe(ch);
        }
        handlers.clear();
      },
    };
  };

  return { makeClient, channelCount: () => channels.size };
}

test('RedisBus fans out valid WsMessage events across 2 independent instances and ignores malformed payloads', async () => {
  const net = createFakeRedisNetwork();
  const busA = new RedisBus({ pub: net.makeClient(), sub: net.makeClient() });
  const busB = new RedisBus({ pub: net.makeClient(), sub: net.makeClient() });

  const receivedA: WsMessage[] = [];
  const receivedB: WsMessage[] = [];

  const unsubA = busA.subscribe('demo', (msg) => receivedA.push(msg));
  const unsubB = busB.subscribe('demo', (msg) => receivedB.push(msg));

  const ball: BallEvent = {
    type: 'ball',
    seq: 42,
    matchId: 'demo',
    cycle: 1,
    innings: 1,
    over: 7,
    ballInOver: 1,
    legal: true,
    batter: 'A. Sharma',
    nonStriker: 'R. Verma',
    bowler: 'K. Pillai',
    runsBat: 6,
    extraType: null,
    extraRuns: 0,
    wicket: null,
    commentary: 'Massive six!',
    ts: new Date().toISOString(),
  };

  await busA.publish('demo', ball);
  assert.equal(receivedA.length, 1);
  assert.equal(receivedB.length, 1);
  assert.equal(receivedB[0]?.type, 'ball');
  assert.equal((receivedB[0] as BallEvent).seq, 42);

  // Inject invalid raw JSON directly on Redis channel; must be ignored safely
  const rawPub = net.makeClient();
  await rawPub.publish('krikbuzz:match:demo', '{bad-json');
  await rawPub.publish('krikbuzz:match:demo', JSON.stringify({ type: 'commentary', seq: 99 }));
  assert.equal(receivedA.length, 1);
  assert.equal(receivedB.length, 1);

  // Unsubscribing last local listener cleans up Redis subscription
  unsubA();
  unsubB();
  assert.equal(net.channelCount(), 0);

  await Promise.all([busA.close(), busB.close(), rawPub.quit()]);
});

test('createMessageBus falls back to InMemoryBus when REDIS_URL is absent', async () => {
  const bus = createMessageBus(undefined);
  let seen = 0;
  const unsub = bus.subscribe('demo', () => {
    seen += 1;
  });
  await bus.publish('demo', {
    type: 'presence',
    matchId: 'demo',
    viewers: 3,
    ts: new Date().toISOString(),
  });
  assert.equal(seen, 1);
  unsub();
  await bus.close();
});
