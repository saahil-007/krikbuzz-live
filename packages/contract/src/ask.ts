import { z } from 'zod';

export const AskIntentSchema = z.enum([
  'score',
  'top_scorer',
  'top_wicket_taker',
  'batter_stats',
  'bowler_stats',
  'run_rate',
  'required_rate',
  'runs_in_over',
  'last_wicket',
  'boundaries',
  'extras',
  'partnership',
  'unsupported',
]);
export type AskIntent = z.infer<typeof AskIntentSchema>;

export const AskRouterOutputSchema = z.object({
  intent: AskIntentSchema,
  player: z.string().trim().min(1).max(80).nullable(),
  over: z.number().int().min(1).max(20).nullable(),
  innings: z.union([z.literal(1), z.literal(2)]).nullable(),
});
export type AskRouterOutput = z.infer<typeof AskRouterOutputSchema>;

export const AskRequestSchema = z.object({
  question: z.string().trim().min(1).max(280),
});
export type AskRequest = z.infer<typeof AskRequestSchema>;

export const AskResponseSchema = z.object({
  answer: z.string().min(1),
  intent: AskIntentSchema.optional(),
  asOfOvers: z.string().optional(),
  label: z.string().min(1).max(40).optional(),
});
export type AskResponse = z.infer<typeof AskResponseSchema>;
