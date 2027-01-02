import { eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { getDb } from "../../db/client.js";
import { withDbRetry } from "../../db/retry.js";
import { playerMessages } from "../../db/schema.js";
import { isImageKeyOf, readAvatar, readImage } from "../../lib/images.js";
import { err } from "../../lib/response.js";

/**
 * `GET /v1/images/<kind>/<owner id>/<content hash>.<ext>` — a stored picture
 * by its key. Public and unauthenticated, like the pictures were when they
 * travelled inline: the 64-bit content hash in the key is unguessable, and the
 * API only hands a key to someone allowed to see that picture. The key names
 * the content, so every response can be cached for good. A profile picture
 * comes back at the size the apps draw it (`readAvatar`). Only reply aliases
 * need a database query.
 */
export const imageRoutes = new Hono();

// Reply images are immutable. Only the two participants get the random
// message id. Resolve the attachment here to keep the admin UUID private.
imageRoutes.get("/replies/:id/:index", async (c) => {
  const { id, index } = c.req.param();
  if (!z.string().uuid().safeParse(id).success || !/^\d$/.test(index))
    return err(c, "NOT_FOUND", "image not found");
  const [row] = await withDbRetry(() =>
    getDb()
      .select({ keys: playerMessages.imageKeys, author: playerMessages.authorId })
      .from(playerMessages)
      .where(eq(playerMessages.id, id)),
  );
  const key = row?.keys[Number(index)];
  if (!key || !row?.author || !isImageKeyOf(key, "feedback", row.author))
    return err(c, "NOT_FOUND", "image not found");
  return serveImage(c, key);
});

imageRoutes.get("/:kind/:owner/:file", async (c) => {
  const key = `${c.req.param("kind")}/${c.req.param("owner")}/${c.req.param("file")}`;
  return serveImage(c, key);
});

async function serveImage(c: Context, key: string) {
  const image = await (key.startsWith("avatars/") ? readAvatar(key) : readImage(key));
  if (!image) return err(c, "NOT_FOUND", "image not found");
  return new Response(image.body, {
    headers: {
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Type": image.contentType,
    },
  });
}
