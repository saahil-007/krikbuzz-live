import { z } from 'zod';

export const RoleSchema = z.enum(['fan', 'admin']);
export type Role = z.infer<typeof RoleSchema>;

export const UserSchema = z.object({
  id: z.string().min(1),
  email: z.email(),
  name: z.string().min(1).max(80),
  role: RoleSchema,
});
export type User = z.infer<typeof UserSchema>;

// Client-supplied role is intentionally omitted/stripped so signup always creates a fan.
export const SignupRequestSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(8).max(128),
  name: z.string().trim().min(1).max(80),
});
export type SignupRequest = z.infer<typeof SignupRequestSchema>;

export const LoginRequestSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(128),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const AuthResponseSchema = z.object({
  token: z.string().min(1),
  user: UserSchema,
});
export type AuthResponse = z.infer<typeof AuthResponseSchema>;

export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const ErrorResponseSchema = z.object({
  error: z.string().min(1),
  reason: z.string().optional(),
  retryAfterSeconds: z.number().int().nonnegative().optional(),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
