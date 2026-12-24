import { z } from 'zod';

export const ExtraTypeSchema = z.enum(['wide', 'noball', 'bye', 'legbye']);
export type ExtraType = z.infer<typeof ExtraTypeSchema>;

export const WicketTypeSchema = z.enum([
  'bowled',
  'caught',
  'lbw',
  'stumped',
  'runout',
  'hitwicket',
]);
export type WicketType = z.infer<typeof WicketTypeSchema>;

export const WicketSchema = z.object({
  type: WicketTypeSchema,
  batter: z.string().min(1),
  fielder: z.string().min(1).nullable().default(null),
});
export type Wicket = z.infer<typeof WicketSchema>;

export const CommentarySourceSchema = z.enum(['ai', 'template']);
export type CommentarySource = z.infer<typeof CommentarySourceSchema>;

// Exact WebSocket "ball" payload shape from PRD section 8.
export const BallEventSchema = z.object({
  type: z.literal('ball'),
  seq: z.number().int().nonnegative(),
  matchId: z.string().min(1),
  cycle: z.number().int().positive(),
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(1).max(20),
  ballInOver: z.number().int().min(0).max(6),
  legal: z.boolean(),
  batter: z.string().min(1),
  nonStriker: z.string().min(1),
  bowler: z.string().min(1),
  runsBat: z.number().int().min(0).max(6),
  extraType: ExtraTypeSchema.nullable(),
  // Total extra runs on this delivery (includes the 1-run penalty for wide/noball).
  extraRuns: z.number().int().min(0).max(7),
  wicket: WicketSchema.nullable(),
  commentary: z.string().max(140).nullable(),
  ts: z.iso.datetime(),
});
export type BallEvent = z.infer<typeof BallEventSchema>;

export const BallsResponseSchema = z.object({
  balls: z.array(BallEventSchema),
});
export type BallsResponse = z.infer<typeof BallsResponseSchema>;

export const TeamInfoSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  shortName: z.string().min(2).max(5),
});
export type TeamInfo = z.infer<typeof TeamInfoSchema>;

export const MatchStatusSchema = z.enum(['live', 'paused', 'completed', 'scheduled']);
export type MatchStatus = z.infer<typeof MatchStatusSchema>;

export const MatchSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  teams: z.tuple([TeamInfoSchema, TeamInfoSchema]),
  status: MatchStatusSchema,
  cycle: z.number().int().positive(),
  latestSeq: z.number().int().nonnegative(),
  innings: z.union([z.literal(1), z.literal(2)]),
  runs: z.number().int().nonnegative(),
  wickets: z.number().int().min(0).max(10),
  overs: z.string().regex(/^\d+\.[0-5]$|^20\.0$/),
  runRate: z.string(),
  target: z.number().int().positive().nullable(),
  innings1Score: z.string().nullable().optional(),
  innings1Overs: z.string().nullable().optional(),
  innings2Score: z.string().nullable().optional(),
  innings2Overs: z.string().nullable().optional(),
  runsNeeded: z.number().int().nonnegative().nullable().optional(),
  ballsRemaining: z.number().int().nonnegative().nullable().optional(),
  inInningsBreak: z.boolean().optional(),
  resultText: z.string().nullable().optional(),
});
export type MatchSummary = z.infer<typeof MatchSummarySchema>;

export const MatchesResponseSchema = z.object({
  matches: z.array(MatchSummarySchema),
});
export type MatchesResponse = z.infer<typeof MatchesResponseSchema>;

export const SimulateActionSchema = z.enum([
  'step',
  'step_over',
  'pause',
  'resume',
  'wicket',
  'jump_innings_2',
  'restart',
  'next_match',
  'switch_replay',
  'set_speed',
]);
export type SimulateAction = z.infer<typeof SimulateActionSchema>;

export const SimulateRequestSchema = z.object({
  action: SimulateActionSchema.optional().default('step'),
  replayId: z.string().min(1).max(40).optional(),
  intervalMs: z.number().int().min(500).max(10000).optional(),
});
export type SimulateRequest = z.infer<typeof SimulateRequestSchema>;

export const HistoricMatchSummarySchema = z.object({
  id: z.string().min(1),
  sourceId: z.string().min(1),
  title: z.string().min(1),
  date: z.string(),
  venue: z.string(),
  attribution: z.string(),
  teams: z.tuple([TeamInfoSchema, TeamInfoSchema]),
  innings1Score: z.string(),
  innings1Overs: z.string(),
  innings2Score: z.string(),
  innings2Overs: z.string(),
  resultText: z.string().nullable(),
  totalDeliveries: z.number().int().nonnegative(),
});
export type HistoricMatchSummary = z.infer<typeof HistoricMatchSummarySchema>;

export const HistoricMatchesResponseSchema = z.object({
  replays: z.array(HistoricMatchSummarySchema),
});
export type HistoricMatchesResponse = z.infer<typeof HistoricMatchesResponseSchema>;

export const AdminSimulatorStatusSchema = z.object({
  matchId: z.string().min(1),
  title: z.string().min(1),
  cycle: z.number().int().positive(),
  latestSeq: z.number().int().nonnegative(),
  paused: z.boolean(),
  intervalMs: z.number().int().positive(),
  activeSourceId: z.string().nullable(),
  divergedFromReplay: z.boolean(),
  inInningsBreak: z.boolean(),
  activeViewers: z.number().int().nonnegative(),
});
export type AdminSimulatorStatus = z.infer<typeof AdminSimulatorStatusSchema>;

// Strictly forbids "seq" on commentary events per PRD section 8 (uses ballSeq only).
export const CommentaryWsSchema = z.strictObject({
  type: z.literal('commentary'),
  matchId: z.string().min(1),
  ballSeq: z.number().int().nonnegative(),
  text: z.string().min(1).max(140),
  source: CommentarySourceSchema,
  ts: z.iso.datetime(),
});
export type CommentaryWs = z.infer<typeof CommentaryWsSchema>;

export const OverSettledWsSchema = z.object({
  type: z.literal('over_settled'),
  matchId: z.string().min(1),
  cycle: z.number().int().positive(),
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(1).max(20),
  runsInOver: z.number().int().nonnegative(),
  winningBucket: z.enum(['0-5', '6-10', '11+']),
  ts: z.iso.datetime(),
});
export type OverSettledWs = z.infer<typeof OverSettledWsSchema>;

export const LeaderboardWsSchema = z.object({
  type: z.literal('leaderboard'),
  matchId: z.string().min(1),
  rows: z.array(
    z.object({
      rank: z.number().int().positive(),
      userId: z.string().min(1),
      name: z.string().min(1),
      points: z.number().int().nonnegative(),
      exactHits: z.number().int().nonnegative(),
    }),
  ),
  ts: z.iso.datetime(),
});
export type LeaderboardWs = z.infer<typeof LeaderboardWsSchema>;

export const ChatWsSchema = z.object({
  type: z.literal('chat'),
  matchId: z.string().min(1),
  id: z.string().min(1),
  userId: z.string().min(1),
  name: z.string().min(1),
  text: z.string().min(1).max(280),
  createdAt: z.iso.datetime(),
});
export type ChatWs = z.infer<typeof ChatWsSchema>;

export const PresenceWsSchema = z.object({
  type: z.literal('presence'),
  matchId: z.string().min(1),
  viewers: z.number().int().nonnegative(),
  ts: z.iso.datetime(),
});
export type PresenceWs = z.infer<typeof PresenceWsSchema>;

export const InningsSummaryWsSchema = z.object({
  type: z.literal('innings_summary'),
  matchId: z.string().min(1),
  cycle: z.number().int().positive(),
  innings: z.union([z.literal(1), z.literal(2)]),
  highlights: z.array(z.string().min(1).max(160)).min(1).max(3),
  source: CommentarySourceSchema,
  ts: z.iso.datetime(),
});
export type InningsSummaryWs = z.infer<typeof InningsSummaryWsSchema>;

export const WsMessageSchema = z.discriminatedUnion('type', [
  BallEventSchema,
  CommentaryWsSchema,
  OverSettledWsSchema,
  LeaderboardWsSchema,
  ChatWsSchema,
  PresenceWsSchema,
  InningsSummaryWsSchema,
]);
export type WsMessage = z.infer<typeof WsMessageSchema>;
