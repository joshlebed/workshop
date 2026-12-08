import { Hono } from "hono";
import { z } from "zod";
import { readGameIcon } from "../../lib/gameIcons.js";
import { err } from "../../lib/response.js";

/**
 * `GET /v1/game-icons/:gameId` — a game's icon from our own copy
 * (`lib/gameIcons.ts`), so a caller never waits on the game's site. Public
 * and unauthenticated: icons are public, and the preview card renderer has no
 * session. Its own mount because `/v1/games` requires auth.
 */
export const gameIconRoutes = new Hono();

const uuidSchema = z.string().uuid();

gameIconRoutes.get("/:gameId", async (c) => {
  const parsed = uuidSchema.safeParse(c.req.param("gameId"));
  const icon = parsed.success ? await readGameIcon(parsed.data) : null;
  if (!icon) {
    c.header("Cache-Control", "public, max-age=300");
    return err(c, "NOT_FOUND", "game icon not found");
  }
  return new Response(icon.body, {
    headers: { "Cache-Control": "public, max-age=86400", "Content-Type": icon.contentType },
  });
});
