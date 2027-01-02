// Request headers for a signed-in caller in route tests:
//
//   app.request("/games", { headers: authHeaders(userId) });
//
// Set SESSION_SECRET before the first call; signing reads the config.

import { signSession } from "../lib/session.js";

export interface AuthHeadersOptions {
  /** Sign the session as this admin impersonating `userId`. */
  impersonatedBy?: string | undefined;
  /** Send this token, such as one a route returned, instead of signing one. */
  token?: string | undefined;
  /** Pass false to leave out the JSON content type. */
  json?: boolean;
}

export function authHeaders(
  userId: string,
  { impersonatedBy, token, json = true }: AuthHeadersOptions = {},
): Record<string, string> {
  const session = token ?? signSession(userId, { impersonatorUserId: impersonatedBy });
  return {
    Authorization: `Bearer ${session}`,
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}
