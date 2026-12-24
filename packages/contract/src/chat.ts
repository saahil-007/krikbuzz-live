import { z } from 'zod';

export const ChatPostRequestSchema = z.object({
  text: z.string().trim().min(1).max(280),
});
export type ChatPostRequest = z.infer<typeof ChatPostRequestSchema>;

export const ChatMessageSchema = z.object({
  id: z.string().min(1),
  matchId: z.string().min(1),
  userId: z.string().min(1),
  name: z.string().min(1),
  text: z.string().min(1).max(280),
  flags: z.array(z.string()).default([]),
  createdAt: z.iso.datetime(),
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;

export const ChatHistoryResponseSchema = z.object({
  messages: z.array(ChatMessageSchema),
});
export type ChatHistoryResponse = z.infer<typeof ChatHistoryResponseSchema>;
