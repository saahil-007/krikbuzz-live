import { z } from 'zod';

export const BucketSchema = z.enum(['0-5', '6-10', '11+']);
export type Bucket = z.infer<typeof BucketSchema>;

export const PredictionRequestSchema = z.object({
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(1).max(20),
  bucket: BucketSchema,
});
export type PredictionRequest = z.infer<typeof PredictionRequestSchema>;

export const PredictionRecordSchema = z.object({
  id: z.string().min(1),
  matchId: z.string().min(1),
  cycle: z.number().int().positive(),
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(1).max(20),
  bucket: BucketSchema,
  points: z.number().int().nonnegative().nullable(),
  actualRuns: z.number().int().nonnegative().nullable(),
  createdAt: z.iso.datetime(),
});
export type PredictionRecord = z.infer<typeof PredictionRecordSchema>;

export const LeaderboardRowSchema = z.object({
  rank: z.number().int().positive(),
  userId: z.string().min(1),
  name: z.string().min(1),
  points: z.number().int().nonnegative(),
  exactHits: z.number().int().nonnegative(),
});
export type LeaderboardRow = z.infer<typeof LeaderboardRowSchema>;

export const LeaderboardResponseSchema = z.object({
  rows: z.array(LeaderboardRowSchema).max(50),
  me: LeaderboardRowSchema.nullable(),
});
export type LeaderboardResponse = z.infer<typeof LeaderboardResponseSchema>;
