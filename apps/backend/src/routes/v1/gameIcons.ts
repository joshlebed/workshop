import { createHash } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import { readSmallGameIcon } from "../../lib/gameIcons.js";
import { err } from "../../lib/response.js";

/**
 * `GET /v1/game-icons/:gameId` — a game's icon from our own small copy
 * (`lib/gameIcons.ts`), so a caller never waits on the game's site. Read by
 * the HighScore app for every game icon.
 * Public and unauthenticated: icons are public, and an `<Image>` sends no
 * session. Its own mount because `/v1/games`
 * requires auth.
 */
export const gameIconRoutes = new Hono();

const uuidSchema = z.string().uuid();

gameIconRoutes.get("/:gameId", async (c) => {
  const parsed = uuidSchema.safeParse(c.req.param("gameId"));
  const icon = parsed.success ? await readSmallGameIcon(parsed.data) : null;
  if (!icon) {
    c.header("Cache-Control", "public, max-age=300");
    return err(c, "NOT_FOUND", "game icon not found");
  }
  const headers = {
    // A day fresh, then shown from the client's copy while it re-checks. The
    // re-check costs no picture when the icon has not changed.
    "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
    ETag: `"${createHash("sha256").update(icon.body).digest("hex").slice(0, 16)}"`,
  };
  const known = c.req.header("if-none-match")?.split(",");
  if (known?.some((tag) => tag.trim().replace(/^W\//, "") === headers.ETag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(icon.body, { headers: { ...headers, "Content-Type": icon.contentType } });
});
