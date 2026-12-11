/**
 * Renders an Open Graph card to a whole PNG before answering.
 *
 * workers-og's `ImageResponse` answers 200 at once and draws into the body
 * stream afterwards, so a render that fails (it throws, or the Worker runs out
 * of CPU) still leaves a 200 with the `Cache-Control` already sent and an
 * empty body, and the edge keeps that empty "image" for as long as the header
 * says: a link previews with no picture for a day or more (the challenge card,
 * Dec 2026). Reading the PNG out first turns a failed render into a 503 that
 * nothing caches.
 */

import { ImageResponse } from "workers-og";
import type { OgFont } from "./fonts.js";
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from "./og.js";

export const OG_RENDER_FAILED_CACHE_CONTROL = "no-store";

export async function renderOgPng(
  html: string,
  fonts: OgFont[],
  cacheControl: string,
): Promise<Response> {
  try {
    const rendered = new ImageResponse(html, {
      width: OG_IMAGE_WIDTH,
      height: OG_IMAGE_HEIGHT,
      format: "png",
      fonts,
    });
    const png = await rendered.arrayBuffer();
    if (png.byteLength === 0) throw new Error("empty render");
    return new Response(png, {
      headers: { "Content-Type": "image/png", "Cache-Control": cacheControl },
    });
  } catch (error) {
    console.error("og render failed", error);
    return new Response("card unavailable", {
      status: 503,
      headers: { "Cache-Control": OG_RENDER_FAILED_CACHE_CONTROL },
    });
  }
}
