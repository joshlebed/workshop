// The pokes v2 inbox (docs/highscore-pokes-v2.md, "Inbox"): received pokes,
// challenges, accepted friend requests and challenge-link joins from the last
// `INBOX_DAYS`. Rules live in `lib/inbox.ts`. Not gated by the viewer (inbox
// reads are always on; only v2 clients show them). Named accounts only: these
// routes stay off the display-name lock's allow-list.

import type { InboxOpenedResponse, InboxResponse } from "@workshop/shared/games";
import { Hono } from "hono";
import { getConfig } from "../../lib/config.js";
import { inboxOpenedAt, loadInbox, markInboxOpened } from "../../lib/inbox.js";
import { err, ok } from "../../lib/response.js";
import { requireAuth } from "../../middleware/auth.js";

export const inboxRoutes = new Hono();

// Part of the Games surface: same 404 flag gate as `/v1/games`.
inboxRoutes.use("*", async (c, next) => {
  const config = getConfig();
  if (!config.isLocal && !config.gamesEnabled) {
    return err(c, "NOT_FOUND", "not found");
  }
  await next();
});
inboxRoutes.use("*", requireAuth);

inboxRoutes.get("/", async (c) => {
  const response: InboxResponse = await loadInbox(c.get("userId"));
  return ok(c, response);
});

/**
 * POST /v1/inbox/opened — the viewer opened the inbox: everything up to now is
 * read. An admin impersonating a player leaves the player's badge alone.
 */
inboxRoutes.post("/opened", async (c) => {
  const userId = c.get("userId");
  if (c.get("impersonatorUserId")) {
    const opened = await inboxOpenedAt(userId);
    const response: InboxOpenedResponse = { openedAt: opened ? opened.toISOString() : null };
    return ok(c, response);
  }
  const now = new Date();
  await markInboxOpened(userId, now);
  const response: InboxOpenedResponse = { openedAt: now.toISOString() };
  return ok(c, response);
});
