import { Hono } from "hono";
import { z } from "zod";
import { readGameIcon } from "../../lib/gameIcons.js";
import { err } from "../../lib/response.js";

/**
 * `GET /v1/game-icons/:gameId` — a game's icon from our own copy
 * (`lib/gameIcons.ts`), so a caller never waits on the game's site. Read by
 * the HighScore app for every game icon and by the preview card renderer.
 * Public and unauthenticated: icons are public, and neither an `<Image>` nor
 * the card renderer sends a session. Its own mount because `/v1/games`
 * requires auth.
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
    headers: {
      // A day fresh, then shown from the client's copy while it re-checks.
      "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
      "Content-Type": icon.contentType,
    },
  });
});
