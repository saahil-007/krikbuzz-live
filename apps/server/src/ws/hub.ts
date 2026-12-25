import type http from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type { WsMessage } from '../../../../packages/contract/src/index.ts';
import type { MessageBus } from '../bus/index.ts';
import type { MatchStore } from '../db/index.ts';

const ONE_MIB = 1024 * 1024;
const DEFAULT_PING_MS = 25_000;
const MAX_PAYLOAD_BYTES = 4096;

interface ClientEntry {
  ws: WebSocket;
  matchId: string;
  mode: 'buffering' | 'live';
  queued: WsMessage[];
  lastSent: number;
  isAlive: boolean;
}

export interface WsHubOptions {
  pingIntervalMs?: number;
  maxBufferedBytes?: number;
  allowedOrigins?: string[];
  onViewerCountChange?: (totalViewers: number) => void;
}

export class WsHub {
  private readonly store: MatchStore;
  private readonly bus: MessageBus;
  private readonly wss: WebSocketServer;
  private readonly rooms = new Map<string, { clients: Set<ClientEntry>; unsubscribe: () => void }>();
  private readonly pingIntervalMs: number;
  private readonly maxBufferedBytes: number;
  private readonly allowedOrigins: Set<string>;
  private readonly onViewerCountChange?: (totalViewers: number) => void;
  private pingTimer: NodeJS.Timeout | null = null;

  constructor(
    store: MatchStore,
    bus: MessageBus,
    opts: WsHubOptions = {},
  ) {
    this.store = store;
    this.bus = bus;
    this.pingIntervalMs = opts.pingIntervalMs ?? DEFAULT_PING_MS;
    this.maxBufferedBytes = opts.maxBufferedBytes ?? ONE_MIB;
    this.allowedOrigins = new Set((opts.allowedOrigins ?? []).map((o) => o.replace(/\/+$/, '')));
    this.onViewerCountChange = opts.onViewerCountChange;

    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_PAYLOAD_BYTES,
    });

    this.startHeartbeat();
  }

  attachToServer(server: http.Server): void {
    server.on('upgrade', (req, socket, head) => {
      this.handleUpgrade(req, socket, head);
    });
  }

  handleUpgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer): void {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/ws') {
      return;
    }

    const origin = req.headers.origin;
    if (this.allowedOrigins.size > 0 && origin && !this.allowedOrigins.has(origin.replace(/\/+$/, ''))) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    const matchId = url.searchParams.get('matchId')?.trim() || 'demo';
    const sinceRaw = url.searchParams.get('since');
    let since: number | null = null;
    if (sinceRaw !== null && sinceRaw !== '') {
      const parsed = Number(sinceRaw);
      if (!Number.isInteger(parsed) || parsed < 0) {
        socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
        socket.destroy();
        return;
      }
      since = parsed;
    }

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      void this.onConnection(ws, matchId, since);
    });
  }

  private getOrCreateRoom(matchId: string) {
    let room = this.rooms.get(matchId);
    if (!room) {
      const clients = new Set<ClientEntry>();
      const unsubscribe = this.bus.subscribe(matchId, (msg) => {
        this.deliverToRoom(matchId, msg);
      });
      room = { clients, unsubscribe };
      this.rooms.set(matchId, room);
    }
    return room;
  }

  private deliverToRoom(matchId: string, msg: WsMessage): void {
    const room = this.rooms.get(matchId);
    if (!room) return;

    for (const client of room.clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;

      if (client.mode === 'buffering') {
        if (client.queued.length >= 1000) {
          client.ws.terminate();
          continue;
        }
        client.queued.push(msg);
        continue;
      }

      if (msg.type === 'ball' && msg.seq <= client.lastSent) {
        continue;
      }

      if (this.sendSafe(client, msg) && msg.type === 'ball') {
        client.lastSent = msg.seq;
      }
    }
  }

  private sendSafe(client: ClientEntry, msg: WsMessage): boolean {
    if (client.ws.readyState !== WebSocket.OPEN) return false;

    // PRD §5 M3: Drop slow sockets whose bufferedAmount exceeds 1 MB; they resume via since.
    if (client.ws.bufferedAmount > this.maxBufferedBytes) {
      client.ws.terminate();
      return false;
    }

    client.ws.send(JSON.stringify(msg));
    return true;
  }

  // Exact 4-step Join Algorithm from PRD §5 M3:
  // 1. Register socket in room in buffering mode; live balls queue on socket.
  // 2. Query balls with seq > since (or current cycle if since omitted).
  // 3. Send them; remember lastSent.
  // 4. Flush queued balls with seq > lastSent; switch to live.
  private async onConnection(ws: WebSocket, matchId: string, since: number | null): Promise<void> {
    const room = this.getOrCreateRoom(matchId);
    const client: ClientEntry = {
      ws,
      matchId,
      mode: 'buffering',
      queued: [],
      lastSent: since ?? 0,
      isAlive: true,
    };

    // Step 1: Register in buffering mode BEFORE async DB query
    room.clients.add(client);
    this.notifyPresence(matchId);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('close', () => {
      this.removeClient(client);
    });

    ws.on('error', () => {
      this.removeClient(client);
    });

    try {
      // Step 2: Query balls
      const match = await this.store.getMatch(matchId);
      if (!match || ws.readyState !== WebSocket.OPEN) {
        if (!match && ws.readyState === WebSocket.OPEN) {
          ws.close(1008, 'Match not found');
        }
        return;
      }

      const history =
        since !== null
          ? await this.store.getBallsSince(matchId, since)
          : await this.store.getCycleBalls(matchId, match.cycle);

      // Step 3: Send them in ascending order; remember lastSent
      let lastSent = since ?? 0;
      for (const ball of history) {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (this.sendSafe(client, ball)) {
          lastSent = ball.seq;
        } else {
          return;
        }
      }
      client.lastSent = lastSent;

      // Step 4: Flush queued messages with seq > lastSent; switch to live
      while (client.queued.length > 0) {
        if (ws.readyState !== WebSocket.OPEN) return;
        const nextMsg = client.queued.shift()!;
        if (nextMsg.type === 'ball') {
          if (nextMsg.seq <= client.lastSent) continue;
          if (!this.sendSafe(client, nextMsg)) return;
          client.lastSent = nextMsg.seq;
        } else {
          if (!this.sendSafe(client, nextMsg)) return;
        }
      }

      client.mode = 'live';
    } catch (err) {
      console.error('[ws] join error:', err);
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1011, 'Internal error');
      }
    }
  }

  private removeClient(client: ClientEntry): void {
    const room = this.rooms.get(client.matchId);
    if (!room) return;
    if (room.clients.delete(client)) {
      if (room.clients.size === 0) {
        room.unsubscribe();
        this.rooms.delete(client.matchId);
      } else {
        this.notifyPresence(client.matchId);
      }
    }
    this.emitTotalViewers();
  }

  private notifyPresence(matchId: string): void {
    const room = this.rooms.get(matchId);
    if (!room) return;
    const msg: WsMessage = {
      type: 'presence',
      matchId,
      viewers: room.clients.size,
      ts: new Date().toISOString(),
    };
    this.deliverToRoom(matchId, msg);
    this.emitTotalViewers();
  }

  private emitTotalViewers(): void {
    if (!this.onViewerCountChange) return;
    let total = 0;
    for (const room of this.rooms.values()) {
      total += room.clients.size;
    }
    this.onViewerCountChange(total);
  }

  private startHeartbeat(): void {
    this.pingTimer = setInterval(() => {
      for (const room of this.rooms.values()) {
        for (const client of room.clients) {
          if (client.ws.readyState !== WebSocket.OPEN) continue;
          if (!client.isAlive) {
            client.ws.terminate();
            continue;
          }
          if (client.ws.bufferedAmount > this.maxBufferedBytes) {
            client.ws.terminate();
            continue;
          }
          client.isAlive = false;
          client.ws.ping();
        }
      }
    }, this.pingIntervalMs);
    this.pingTimer.unref?.();
  }

  async close(): Promise<void> {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    for (const room of this.rooms.values()) {
      room.unsubscribe();
      for (const client of room.clients) {
        client.ws.close();
      }
    }
    this.rooms.clear();
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }
}
