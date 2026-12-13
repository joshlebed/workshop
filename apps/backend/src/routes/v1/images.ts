import { Hono } from "hono";
import { avatarRedirect, readImage } from "../../lib/images.js";
import { err } from "../../lib/response.js";

/**
 * `GET /v1/images/<kind>/<owner id>/<content hash>.<ext>` — a stored picture
 * by its key. Public and unauthenticated, like the pictures were when they
 * travelled inline: the 64-bit content hash in the key is unguessable, and the
 * API only hands a key to someone allowed to see that picture. The key names
 * the content. S3 avatar downloads use a temporary redirect. Other images
 * are served inline. Neither path needs a database query.
 */
export const imageRoutes = new Hono();

imageRoutes.get("/:kind/:owner/:file", async (c) => {
  const key = `${c.req.param("kind")}/${c.req.param("owner")}/${c.req.param("file")}`;
  const redirect = await avatarRedirect(c, key, true);
  if (redirect) return redirect;
  const image = await readImage(key);
  if (!image) return err(c, "NOT_FOUND", "image not found");
  return new Response(image.body, {
    headers: {
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Type": image.contentType,
    },
  });
});
