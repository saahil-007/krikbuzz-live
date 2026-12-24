import type { MatchStore } from './store.ts';
import { MemoryMatchStore } from './memory-store.ts';
import { PgMatchStore } from './pg-store.ts';

export * from './store.ts';
export * from './schema.ts';
export { MemoryMatchStore } from './memory-store.ts';
export { PgMatchStore } from './pg-store.ts';

export function createStore(databaseUrl?: string): MatchStore {
  if (databaseUrl && databaseUrl.trim().length > 0) {
    return new PgMatchStore(databaseUrl.trim());
  }
  console.warn(
    '[krikbuzz] DATABASE_URL not set; running with in-memory store until PostgreSQL is configured.',
  );
  return new MemoryMatchStore();
}
