import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { logger } from "./logger.js";

/**
 * Turns an icon into a PNG the app and the preview card can both draw: SVG
 * rasterized, oversized pictures scaled down, and dark art on a transparent
 * background set on a light tile (it vanishes on HighScore's dark cards).
 *
 * The renderer is resvg compiled to WebAssembly: no native binary to match to
 * the Lambda's architecture, one `.wasm` file beside the handler
 * (scripts/bundle.mjs copies it). It is loaded on first use, never at init.
 *
 * resvg runs no script and loads nothing from the network or the disk (no
 * system fonts, no external `href`), so an SVG can only draw what is inside
 * it. It runs on the request thread and cannot be interrupted, so the input
 * is capped (`MAX_SVG_BYTES`) and the output is at most `ICON_SIZE` square.
 */

/** Side of every picture this module produces, in pixels. */
export const ICON_SIZE = 512;
export const MAX_SVG_BYTES = 256 * 1024;
const PROBE_SIZE = 64;
const TILE_COLOR = "#F5F2EE";
/** Share of the tile left empty on each side of the art. */
const TILE_PADDING = 0.12;

// Set by scripts/bundle.mjs (esbuild `define`) to the wasm file's name beside
// the handler; undefined when running from source (tsx, vitest).
declare const __RESVG_WASM_FILE__: string | undefined;

let ready: Promise<boolean> | null = null;

function loadRenderer(): Promise<boolean> {
  ready ??= (async () => {
    try {
      const path =
        typeof __RESVG_WASM_FILE__ === "string"
          ? join(__dirname, __RESVG_WASM_FILE__)
          : createRequire(import.meta.url).resolve("@resvg/resvg-wasm/index_bg.wasm");
      await initWasm(await readFile(path));
      return true;
    } catch (error) {
      logger.error("icon rasterizer unavailable", { error });
      return false;
    }
  })();
  return ready;
}

export interface Rendered {
  png: Buffer;
  /** RGBA, `width * height * 4` bytes. */
  pixels: Uint8Array;
}

export async function render(svg: string, size: number): Promise<Rendered | null> {
  if (!(await loadRenderer())) return null;
  try {
    const resvg = new Resvg(svg, { fitTo: { mode: "width", value: size } });
    try {
      const image = resvg.render();
      try {
        return { png: Buffer.from(image.asPng()), pixels: image.pixels };
      } finally {
        image.free();
      }
    } finally {
      resvg.free();
    }
  } catch {
    // Not an SVG resvg can read.
    return null;
  }
}

/**
 * Any SVG as a PNG `width` pixels wide, for callers that compose their own
 * picture (the challenge card). `fonts` are the only fonts its text can use.
 * Null when the renderer is unavailable or the SVG cannot be read.
 */
export async function rasterizeSvg(
  svg: string,
  width: number,
  fonts: Uint8Array[] = [],
): Promise<Buffer | null> {
  if (!(await loadRenderer())) return null;
  try {
    const resvg = new Resvg(svg, {
      fitTo: { mode: "width", value: width },
      font: { fontBuffers: fonts, loadSystemFonts: false },
    });
    try {
      const image = resvg.render();
      try {
        return Buffer.from(image.asPng());
      } finally {
        image.free();
      }
    } finally {
      resvg.free();
    }
  } catch (error) {
    logger.warn("svg rasterize failed", { error });
    return null;
  }
}

/**
 * How wide an SVG's drawing is, in its own units, without rendering it. The
 * text card uses it to know whether a line fits. Null when it cannot be read
 * or draws nothing.
 */
export async function measureSvgWidth(svg: string, fonts: Uint8Array[]): Promise<number | null> {
  if (!(await loadRenderer())) return null;
  try {
    const resvg = new Resvg(svg, { font: { fontBuffers: fonts, loadSystemFonts: false } });
    try {
      return resvg.getBBox()?.width ?? null;
    } finally {
      resvg.free();
    }
  } catch {
    return null;
  }
}

/** How much of a picture is drawn, and how bright the drawn part is (both 0..1). */
function pixelStats(pixels: Uint8Array): { coverage: number; luminance: number } {
  let alpha = 0;
  let luminance = 0;
  let visible = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const a = (pixels[i + 3] ?? 0) / 255;
    alpha += a;
    if (a > 0.5) {
      visible += 1;
      luminance +=
        (0.2126 * (pixels[i] ?? 0) +
          0.7152 * (pixels[i + 1] ?? 0) +
          0.0722 * (pixels[i + 2] ?? 0)) /
        255;
    }
  }
  const count = pixels.length / 4;
  return {
    coverage: count === 0 ? 0 : alpha / count,
    luminance: visible === 0 ? 0 : luminance / visible,
  };
}

/** Nothing (or next to nothing) was drawn: an SVG of text with no font, an unreadable picture. */
function isBlank(stats: { coverage: number }): boolean {
  return stats.coverage < 0.02;
}

/** Dark art with a see-through background: unreadable on a dark card. */
function needsTile(stats: { coverage: number; luminance: number }): boolean {
  return stats.coverage < 0.85 && stats.luminance < 0.3;
}

/** An SVG that draws `inner` (an SVG document or a raster `data:` URL) at `size`, optionally on the tile. */
function frame(href: string, size: number, tile: boolean): string {
  const pad = tile ? Math.round(size * TILE_PADDING) : 0;
  const art = size - pad * 2;
  const background = tile ? `<rect width="${size}" height="${size}" fill="${TILE_COLOR}"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${background}<image x="${pad}" y="${pad}" width="${art}" height="${art}" preserveAspectRatio="xMidYMid meet" xlink:href="${href}"/></svg>`;
}

export interface IconSource {
  kind: "png" | "jpeg" | "svg";
  body: Buffer;
  /** Shorter side in pixels; ignored for an SVG. */
  size: number;
}

export interface PreparedIcon {
  contentType: "image/png" | "image/jpeg";
  body: Buffer;
  /** What was done to the source: nothing, or re-drawn as a PNG. */
  redrawn: boolean;
}

/**
 * The picture to store for an icon, or null when it draws nothing (or the
 * renderer is unavailable and the source needs it). A PNG or JPEG that needs
 * no change is returned as it came.
 */
export async function prepareIcon(source: IconSource): Promise<PreparedIcon | null> {
  const mime = source.kind === "svg" ? "image/svg+xml" : `image/${source.kind}`;
  if (source.kind === "svg" && source.body.byteLength > MAX_SVG_BYTES) return null;
  const href = `data:${mime};base64,${source.body.toString("base64")}`;

  const probe = await render(frame(href, PROBE_SIZE, false), PROBE_SIZE);
  if (!probe) {
    // No renderer: a raster icon is still usable as it is; an SVG is not.
    return source.kind === "svg"
      ? null
      : { contentType: `image/${source.kind}`, body: source.body, redrawn: false };
  }
  const stats = pixelStats(probe.pixels);
  if (isBlank(stats)) return null;

  const tile = needsTile(stats);
  if (source.kind !== "svg" && !tile && source.size <= ICON_SIZE) {
    return { contentType: `image/${source.kind}`, body: source.body, redrawn: false };
  }
  const size = source.kind === "svg" ? ICON_SIZE : Math.min(ICON_SIZE, source.size);
  const drawn = await render(frame(href, size, tile), size);
  return drawn ? { contentType: "image/png", body: drawn.png, redrawn: true } : null;
}
