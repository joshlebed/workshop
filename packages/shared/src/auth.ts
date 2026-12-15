// Imported by Metro. Keep runtime dependencies limited to Zod.
import { z } from "zod";

export const userSchema = z.object({
  id: z.string().min(1),
  email: z.string().nullable(),
  displayName: z.string().nullable(),
  /** Server-authored admin flag. Clients use it only to reveal admin UI. */
  isAdmin: z.boolean(),
  /**
   * The profile picture as something an image can load: an `https` URL of the
   * API's image route. Null when using initials. Uploads send a base64
   * `data:` URL here.
   */
  avatarUrl: z.string().nullable(),
  /**
   * Account-level Letterboxd username — set once in settings, reused by
   * every Letterboxd-match list the user is a member of. `null` = not
   * connected.
   */
  letterboxdUsername: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type User = z.infer<typeof userSchema>;

const authImpersonationSchema = z.object({
  adminUserId: z.string(),
  adminEmail: z.string().nullable(),
  adminDisplayName: z.string().nullable(),
});
export type AuthImpersonation = z.infer<typeof authImpersonationSchema>;

/**
 * `impersonation` reads as `null` when a server leaves it out, which is what
 * the clients' `res.impersonation ?? null` did before the schema existed.
 */
const impersonationField = authImpersonationSchema.nullable().default(null);

export const meSchema = z.object({
  user: userSchema,
  impersonation: impersonationField,
});
export type Me = z.infer<typeof meSchema>;

export const authResponseSchema = z.object({
  user: userSchema,
  token: z.string().min(1),
  /** Rotated refresh credential. Native only; browsers receive an HttpOnly cookie. */
  refreshToken: z.string().min(1).optional(),
  /** Optional for rolling compatibility with servers predating managed sessions. */
  sessionMode: z.enum(["legacy", "managed"]).optional(),
  needsDisplayName: z.boolean(),
  impersonation: impersonationField,
});
export type AuthResponse = z.infer<typeof authResponseSchema>;

/**
 * `POST /v1/auth/dev` (dev and sandbox backends only). The configured form
 * signs in as the backend's dev identity (`DEV_AUTH_EMAIL`, the account the
 * dev seed populates), so automatic sign-in, both apps' dev buttons and the
 * seed always agree. Tests send an explicit scratch email instead.
 */
export const DEV_SIGN_IN_CONFIGURED = { identity: "configured" } as const;
export type DevSignInRequest =
  typeof DEV_SIGN_IN_CONFIGURED | { email: string; displayName?: string | null };

/** `PATCH /v1/users/me`, `DELETE /v1/users/me/letterboxd`. */
export const userResponseSchema = z.object({ user: userSchema });

/** `PUT /v1/users/me/letterboxd`. */
export const letterboxdConnectResponseSchema = z.object({
  user: userSchema,
  filmCount: z.number(),
});
