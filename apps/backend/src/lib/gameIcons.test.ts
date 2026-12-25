// The game icon cache on real SQL (PGlite), the real local image driver (a
// temp directory, set in test-setup.ts) and the real rasterizer; only the
// internet is fake.

import { crc32, deflateSync } from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { Hono } from "hono";
import { beforeAll, describe, expect, it, vi } from "vitest";

let testDb: ReturnType<typeof drizzle>;

vi.mock("../db/client.js", () => ({ getDb: () => testDb }));

import { gameIconRoutes } from "../routes/v1/gameIcons.js";
import {
  manifestIconCandidates,
  measureIcon,
  pageIconCandidates,
  rankIcons,
} from "./gameIconPicker.js";
import { GAME_ICON_RETRY_MS, GAME_ICON_TTL_MS, readGameIcon } from "./gameIcons.js";
import { ICON_SIZE, MAX_SVG_BYTES, prepareIcon } from "./iconRaster.js";
import { putImageObject } from "./imageStorage.js";
import { readImageDimensions } from "./link-preview/image-validation.js";

type Rgba = [number, number, number, number];

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** A real PNG: `art` in the middle half, `background` around it. */
function png(width: number, height: number, art: Rgba, background: Rgba = art): Buffer {
  const rows = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 4);
    for (let x = 0; x < width; x++) {
      const inside =
        x >= width / 4 && x < (width * 3) / 4 && y >= height / 4 && y < (height * 3) / 4;
      rows.set(inside ? art : background, row + 1 + x * 4);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** An `.ico` holding one PNG. */
function ico(image: Buffer): Buffer {
  const header = Buffer.alloc(22);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header.writeUInt32LE(image.length, 14);
  header.writeUInt32LE(22, 18);
  return Buffer.concat([header, image]);
}

const RED: Rgba = [220, 40, 40, 255];
const BLUE: Rgba = [40, 80, 220, 255];
const BLACK: Rgba = [10, 10, 10, 255];
const CLEAR: Rgba = [0, 0, 0, 0];
const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#e33"/></svg>',
);
// Text needs a font, and the rasterizer loads none: this draws nothing.
const EMOJI_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><text x="32" y="50" font-size="52">🍿</text></svg>',
);

const sizeOf = (bytes: Buffer) => readImageDimensions(bytes)?.width;

describe("choosing an icon", () => {
  it("reads link tags, the manifest link and share images off a page", () => {
    const html = `<head>
      <link rel="apple-touch-icon" sizes="180x180" href="/touch.png">
      <link href='favicon.ico?v=1&amp;x=2' rel='shortcut icon'>
      <link rel="manifest" href="/site.webmanifest">
      <link rel="stylesheet" href="/app.css">
      <meta property="og:image" content="https://cdn.example/share.png">
    </head>`;
    expect(pageIconCandidates(html, new URL("https://game.example/play/"))).toEqual({
      candidates: [
        { url: "https://game.example/touch.png", source: "apple-touch-icon" },
        { url: "https://game.example/play/favicon.ico?v=1&x=2", source: "link-icon" },
        { url: "https://cdn.example/share.png", source: "share-image" },
      ],
      manifestUrl: "https://game.example/site.webmanifest",
    });
  });

  it("reads a manifest's icons relative to the manifest, and marks maskable-only ones", () => {
    const manifest = JSON.stringify({
      icons: [
        { src: "icons/512.png", sizes: "512x512" },
        { src: "/mask.png", purpose: "maskable" },
        { src: "both.png", purpose: "any maskable" },
        { sizes: "64x64" },
      ],
    });
    expect(manifestIconCandidates(manifest, new URL("https://game.example/pwa/m.json"))).toEqual([
      { url: "https://game.example/pwa/icons/512.png", source: "manifest" },
      { url: "https://game.example/mask.png", source: "manifest-maskable" },
      { url: "https://game.example/pwa/both.png", source: "manifest" },
    ]);
    expect(manifestIconCandidates("<html>not json</html>", new URL("https://x.example/"))).toEqual(
      [],
    );
  });

  it("measures a candidate by its bytes, and refuses what is not a square picture", () => {
    expect(measureIcon(png(192, 192, RED))).toMatchObject({ kind: "png", size: 192 });
    expect(measureIcon(SVG)).toMatchObject({ kind: "svg" });
    // The PNG inside an .ico is the icon.
    const fromIco = measureIcon(ico(png(256, 256, RED)));
    expect(fromIco).toMatchObject({ kind: "png", size: 256 });
    expect(sizeOf(fromIco?.body ?? Buffer.alloc(0))).toBe(256);
    // A 1200x630 share card is not an icon; an HTML error page is not a picture.
    expect(measureIcon(png(240, 126, RED))).toBeNull();
    expect(
      measureIcon(Buffer.from("<!doctype html><html><body>Not found</body></html>")),
    ).toBeNull();
  });

  it("ranks the site's own sharp icon over a bigger picture that is not quite an icon", () => {
    const of = (source: Parameters<typeof rankIcons>[0][number]["source"], size: number) => ({
      source,
      icon: { kind: "png" as const, body: Buffer.alloc(0), size },
    });
    const svg = {
      source: "link-icon" as const,
      icon: { kind: "svg" as const, body: SVG, size: Infinity },
    };
    const order = (list: Parameters<typeof rankIcons>[0]) =>
      rankIcons(list).map((c) => `${c.source} ${c.icon.kind === "svg" ? "svg" : c.icon.size}`);

    // MapTap: Google has 32px, the manifest 512px.
    expect(order([of("google", 32), of("manifest", 512)])[0]).toBe("manifest 512");
    // A 180px touch icon beats a 512px maskable (padded) and a 256px Google copy.
    expect(
      order([of("google", 256), of("manifest-maskable", 512), of("apple-touch-icon", 180)]),
    ).toEqual(["apple-touch-icon 180", "manifest-maskable 512", "google 256"]);
    // A touch icon is made as a tile: it beats a bigger manifest or favicon file.
    expect(order([of("manifest", 512), of("link-icon", 256), of("apple-touch-icon", 180)])[0]).toBe(
      "apple-touch-icon 180",
    );
    expect(order([of("manifest", 512), of("apple-touch-icon", 120)])[0]).toBe("manifest 512");
    // The site's SVG beats its 64px favicon, but not its 192px icon.
    expect(order([of("link-icon", 64), svg])[0]).toBe("link-icon svg");
    expect(order([svg, of("manifest", 192)])[0]).toBe("manifest 192");
    // Among small leftovers only size counts.
    expect(order([of("link-icon", 48), of("google", 128)])[0]).toBe("google 128");
  });
});

describe("preparing an icon to store", () => {
  it("leaves a good PNG alone", async () => {
    const body = png(192, 192, RED);
    expect(await prepareIcon({ kind: "png", body, size: 192 })).toEqual({
      contentType: "image/png",
      body,
      redrawn: false,
    });
  });

  it("rasterizes an SVG to a 512px PNG", async () => {
    const out = await prepareIcon({ kind: "svg", body: SVG, size: Infinity });
    expect(out?.contentType).toBe("image/png");
    expect(sizeOf(out?.body ?? Buffer.alloc(0))).toBe(ICON_SIZE);
  });

  it("refuses an SVG that draws nothing, and one over the size cap", async () => {
    expect(await prepareIcon({ kind: "svg", body: EMOJI_SVG, size: Infinity })).toBeNull();
    const huge = Buffer.concat([SVG, Buffer.alloc(MAX_SVG_BYTES, " ")]);
    expect(await prepareIcon({ kind: "svg", body: huge, size: Infinity })).toBeNull();
  });

  it("puts dark art with a see-through background on a light tile", async () => {
    const dark = await prepareIcon({ kind: "png", body: png(200, 200, BLACK, CLEAR), size: 200 });
    expect(dark?.redrawn).toBe(true);
    // Light art on the same background is readable on a dark card: untouched.
    const light = await prepareIcon({
      kind: "png",
      body: png(200, 200, [240, 240, 240, 255], CLEAR),
      size: 200,
    });
    expect(light?.redrawn).toBe(false);
  });

  it("scales an oversized picture down to 512px", async () => {
    const out = await prepareIcon({ kind: "png", body: png(1024, 1024, RED), size: 1024 });
    expect(sizeOf(out?.body ?? Buffer.alloc(0))).toBe(ICON_SIZE);
  });
});

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse("2026-12-01T00:00:00Z");

let nextGame = 0;
/** A game at `https://game<n>.example/play`; returns its id and host. */
async function addGame(iconUrl: string | null) {
  nextGame += 1;
  const id = `00000000-0000-4000-8000-${String(nextGame).padStart(12, "0")}`;
  const host = `game${nextGame}.example`;
  const client = (testDb as unknown as { $client: PGlite }).$client;
  await client.query(
    "INSERT INTO games (id, normalized_url, url, title, icon_url) VALUES ($1, $2, $3, 'Game', $4)",
    [id, host, `https://${host}/play`, iconUrl],
  );
  return {
    id,
    page: `https://${host}/play`,
    origin: `https://${host}`,
    google: `https://www.google.com/s2/favicons?domain=${host}&sz=256`,
  };
}

/** A fake internet: answers from `sites`, and records every URL asked. */
function internet(sites: Record<string, Buffer | string | null>) {
  const asked: string[] = [];
  return {
    asked,
    sites,
    fetchBytes: async (url: string) => {
      asked.push(url);
      const body = sites[url];
      return body == null ? null : Buffer.from(body);
    },
  };
}

describe("game icon cache", () => {
  beforeAll(async () => {
    process.env.STAGE = "local";
    process.env.DATABASE_URL = "postgres://test";
    process.env.SESSION_SECRET = "x".repeat(32);
    testDb = drizzle(new PGlite());
    await migrate(testDb, { migrationsFolder: "./drizzle" });
  });

  it("takes the manifest's 512px icon over the blurry Google copy we had stored", async () => {
    const game = await addGame("https://www.google.com/s2/favicons?domain=x.example&sz=128");
    const big = png(512, 512, RED);
    const net = internet({
      [game.page]: '<link rel="manifest" href="/m.json"><link rel="icon" href="/favicon.ico">',
      [`${game.origin}/m.json`]: JSON.stringify({ icons: [{ src: "/512.png" }] }),
      [`${game.origin}/512.png`]: big,
      [`${game.origin}/favicon.ico`]: ico(png(32, 32, BLUE)),
      [game.google]: png(32, 32, BLUE),
    });

    expect(await readGameIcon(game.id, { ...net, now: () => T0 })).toEqual({
      contentType: "image/png",
      body: big,
    });
  });

  it("stores a site's SVG icon as a PNG", async () => {
    const icon = "https://vector.example/icon.svg";
    const game = await addGame(icon);
    const net = internet({ [icon]: SVG, [game.google]: png(64, 64, BLUE) });

    const got = await readGameIcon(game.id, { ...net, now: () => T0 });
    expect(got?.contentType).toBe("image/png");
    expect(sizeOf(got?.body ?? Buffer.alloc(0))).toBe(ICON_SIZE);
  });

  it("passes over an icon that draws nothing for the next best", async () => {
    const icon = "https://emoji.example/favicon.svg";
    const game = await addGame(icon);
    const fallback = png(64, 64, BLUE);
    const net = internet({ [icon]: EMOJI_SVG, [game.google]: fallback });

    expect((await readGameIcon(game.id, { ...net, now: () => T0 }))?.body).toEqual(fallback);
  });

  it("asks the internet once, then serves its own copy for a week", async () => {
    const icon = "https://cdn.example/week.png";
    const game = await addGame(icon);
    const first = png(192, 192, RED);
    const second = png(192, 192, BLUE);
    const net = internet({ [icon]: first });

    expect((await readGameIcon(game.id, { ...net, now: () => T0 }))?.body).toEqual(first);
    const asks = net.asked.length;
    expect(net.asked).toContain(game.page);

    // The site changes its icon; inside the week we still serve our copy.
    net.sites[icon] = second;
    const later = await readGameIcon(game.id, { ...net, now: () => T0 + GAME_ICON_TTL_MS - 1 });
    expect(later?.body).toEqual(first);
    expect(net.asked).toHaveLength(asks);

    const afterAWeek = await readGameIcon(game.id, { ...net, now: () => T0 + GAME_ICON_TTL_MS });
    expect(afterAWeek?.body).toEqual(second);
  });

  it("keeps serving the old copy when a refresh fails, and retries in an hour", async () => {
    const icon = "https://flaky.example/icon.png";
    const game = await addGame(icon);
    const old = png(192, 192, RED);
    const net = internet({ [icon]: old });
    await readGameIcon(game.id, { ...net, now: () => T0 });

    net.sites[icon] = null;
    const stale = T0 + 8 * DAY;
    expect((await readGameIcon(game.id, { ...net, now: () => stale }))?.body).toEqual(old);
    const asksWhileDown = net.asked.length;

    // Inside the hour the dead site is not asked again.
    const again = await readGameIcon(game.id, {
      ...net,
      now: () => stale + GAME_ICON_RETRY_MS - 1,
    });
    expect(again?.body).toEqual(old);
    expect(net.asked).toHaveLength(asksWhileDown);

    const fresh = png(192, 192, BLUE);
    net.sites[icon] = fresh;
    const back = await readGameIcon(game.id, { ...net, now: () => stale + GAME_ICON_RETRY_MS });
    expect(back?.body).toEqual(fresh);
  });

  it("replaces a copy an older picker chose on its next read, not in a week", async () => {
    const icon = "https://old.example/icon.png";
    const game = await addGame(icon);
    const blurry = png(32, 32, BLUE);
    const sharp = png(192, 192, RED);
    // What the first version stored: no `v`, checked a minute ago.
    await putImageObject(
      `game-icons/${game.id}.json`,
      Buffer.from(
        JSON.stringify({
          checkedAt: new Date(T0 - 60_000).toISOString(),
          ok: true,
          contentType: "image/png",
          body: blurry.toString("base64"),
        }),
      ),
      "application/json",
    );

    const net = internet({ [icon]: sharp });
    expect((await readGameIcon(game.id, { ...net, now: () => T0 }))?.body).toEqual(sharp);
  });

  it("remembers 'no icon' for an hour, not a week", async () => {
    const game = await addGame(null);
    const net = internet({});

    expect(await readGameIcon(game.id, { ...net, now: () => T0 })).toBeNull();
    const asks = net.asked.length;
    expect(
      await readGameIcon(game.id, { ...net, now: () => T0 + GAME_ICON_RETRY_MS - 1 }),
    ).toBeNull();
    expect(net.asked).toHaveLength(asks);
    await readGameIcon(game.id, { ...net, now: () => T0 + GAME_ICON_RETRY_MS });
    expect(net.asked.length).toBeGreaterThan(asks);
  });

  it("asks nobody about a game that does not exist", async () => {
    const net = internet({});
    const missing = "00000000-0000-4000-8000-999999999999";
    expect(await readGameIcon(missing, { ...net, now: () => T0 })).toBeNull();
    expect(net.asked).toEqual([]);
  });

  it("serves a small copy from GET /v1/game-icons/:gameId without a session", async () => {
    const icon = "https://route.example/icon.png";
    const game = await addGame(icon);
    const body = png(512, 512, RED);
    const net = internet({ [icon]: body });
    await readGameIcon(game.id, net);

    const app = new Hono().route("/v1/game-icons", gameIconRoutes);
    const res = await app.request(`/v1/game-icons/${game.id}`);
    expect(res.status).toBe(200);
    const small = Buffer.from(await res.arrayBuffer());
    expect(readImageDimensions(small)).toEqual({ width: 160, height: 160 });
    expect(res.headers.get("content-type")).toBe("image/jpeg");

    // The stored small copy answers from now on, and costs nothing to re-check.
    const again = await app.request(`/v1/game-icons/${game.id}`);
    expect(Buffer.from(await again.arrayBuffer())).toEqual(small);
    const recheck = await app.request(`/v1/game-icons/${game.id}`, {
      headers: { "If-None-Match": res.headers.get("etag") ?? "" },
    });
    expect(recheck.status).toBe(304);
    expect((await recheck.arrayBuffer()).byteLength).toBe(0);

    // The challenge card still draws from the full picture.
    expect((await readGameIcon(game.id, net))?.body).toEqual(body);
    expect((await app.request("/v1/game-icons/not-a-uuid")).status).toBe(404);
  });
});
