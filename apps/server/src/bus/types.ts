import type { WsMessage } from '../../../../packages/contract/src/index.ts';

export type BusHandler = (msg: WsMessage) => void;

export interface MessageBus {
  publish(matchId: string, msg: WsMessage): Promise<void>;
  subscribe(matchId: string, handler: BusHandler): () => void;
  close(): Promise<void>;
}
