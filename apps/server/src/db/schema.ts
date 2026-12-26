import {
  boolean,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import type { ExtraType, TeamInfo, Wicket } from '../../../../packages/contract/src/index.ts';
import type { MatchConfig } from '../../../../packages/engine/src/index.ts';

export const krikbuzzSchema = pgSchema('krikbuzz');

export const users = krikbuzzSchema.table(
  'users',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    name: text('name').notNull(),
    role: text('role').notNull().default('fan'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('users_email_lower_idx').on(sql`lower(${t.email})`)],
);

export const matches = krikbuzzSchema.table('matches', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  teams: jsonb('teams').$type<[TeamInfo, TeamInfo]>().notNull(),
  config: jsonb('config').$type<MatchConfig>().notNull(),
  status: text('status').notNull().default('live'),
  cycle: integer('cycle').notNull().default(1),
  nextSeq: integer('next_seq').notNull().default(1),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const balls = krikbuzzSchema.table(
  'balls',
  {
    matchId: text('match_id').notNull(),
    seq: integer('seq').notNull(),
    cycle: integer('cycle').notNull(),
    innings: smallint('innings').notNull(),
    over: smallint('over').notNull(),
    ballInOver: smallint('ball_in_over').notNull(),
    legal: boolean('legal').notNull(),
    batter: text('batter').notNull(),
    nonStriker: text('non_striker').notNull(),
    bowler: text('bowler').notNull(),
    runsBat: smallint('runs_bat').notNull(),
    extraType: text('extra_type').$type<ExtraType | null>(),
    extraRuns: smallint('extra_runs').notNull().default(0),
    wicket: jsonb('wicket').$type<Wicket | null>(),
    ts: timestamp('ts', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.matchId, t.seq] }),
    index('balls_match_cycle_innings_over_idx').on(t.matchId, t.cycle, t.innings, t.over),
  ],
);

export const commentary = krikbuzzSchema.table(
  'commentary',
  {
    matchId: text('match_id').notNull(),
    ballSeq: integer('ball_seq').notNull(),
    text: text('text').notNull(),
    source: text('source').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.matchId, t.ballSeq] })],
);

export const predictions = krikbuzzSchema.table(
  'predictions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    matchId: text('match_id').notNull(),
    cycle: integer('cycle').notNull(),
    innings: smallint('innings').notNull(),
    over: smallint('over').notNull(),
    bucket: text('bucket').notNull(),
    points: integer('points'),
    actualRuns: integer('actual_runs'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('predictions_unique_idx').on(t.matchId, t.cycle, t.innings, t.over, t.userId),
  ],
);

export const chatMessages = krikbuzzSchema.table(
  'chat_messages',
  {
    id: text('id').primaryKey(),
    matchId: text('match_id').notNull(),
    userId: text('user_id').notNull(),
    name: text('name').notNull(),
    text: text('text').notNull(),
    flags: jsonb('flags').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('chat_match_created_idx').on(t.matchId, t.createdAt)],
);

export const inningsSummaries = krikbuzzSchema.table(
  'innings_summaries',
  {
    matchId: text('match_id').notNull(),
    cycle: integer('cycle').notNull(),
    innings: smallint('innings').notNull(),
    highlights: jsonb('highlights').$type<string[]>().notNull(),
    source: text('source').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.matchId, t.cycle, t.innings] })],
);

