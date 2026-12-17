// Вхід — вибір користувача з сиду; сесія в httpOnly-cookie.
import { z } from "zod";
import { Id, Role } from "./primitives.ts";

export const SESSION_COOKIE = "rental_session";
export const REQUEST_ID_HEADER = "x-request-id";

export const UserSummary = z
  .object({ id: Id, name: z.string(), role: Role, locationId: Id.nullable() })
  .strict();
export type UserSummary = z.infer<typeof UserSummary>;

export const LoginRequest = z.object({ userId: Id }).strict();
export type LoginRequest = z.infer<typeof LoginRequest>;

export const SessionResponse = z.object({ user: UserSummary }).strict();
export type SessionResponse = z.infer<typeof SessionResponse>;

export const UserListResponse = z.object({ users: z.array(UserSummary) }).strict();
export type UserListResponse = z.infer<typeof UserListResponse>;

/** Перевірка готовності для балансувальника: база доступна. Redis не обов'язковий. */
export const HealthResponse = z.object({ status: z.literal("ok"), redis: z.enum(["up", "down"]) }).strict();
export type HealthResponse = z.infer<typeof HealthResponse>;
