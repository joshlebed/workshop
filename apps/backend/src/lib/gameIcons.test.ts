// The game icon cache on real SQL (PGlite) and the real local image driver
// (a temp directory, set in test-setup.ts); only the third-party fetch is fake.

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { Hono } from "hono";
import { beforeAll, describe, expect, it, vi } from "vitest";

let testDb: ReturnType<typeof drizzle>;

vi.mock("../db/client.js", () => ({ getDb: () => testDb }));

import { gameIconRoutes } from "../routes/v1/gameIcons.js";
import { GAME_ICON_RETRY_MS, GAME_ICON_TTL_MS, rasterIconType, readGameIcon } from "./gameIcons.js";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const PNG_2 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]);
const SVG = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>");

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse("2026-12-01T00:00:00Z");

let nextGame = 0;
async function addGame(iconUrl: string | null): Promise<string> {
  nextGame += 1;
  const id = `00000000-0000-4000-8000-${String(nextGame).padStart(12, "0")}`;
  const client = (testDb as unknown as { $client: PGlite }).$client;
  await client.query(
    "INSERT INTO games (id, normalized_url, url, title, icon_url) VALUES ($1, $2, $3, 'Game', $4)",
    [id, `game${nextGame}.example`, `https://game${nextGame}.example/play`, iconUrl],
  );
  return id;
}

/** A fake third party: answers from `sites`, and records every URL asked. */
function thirdParty(sites: Record<string, Buffer | null>) {
  const asked: string[] = [];
  return {
    asked,
    sites,
    fetchBytes: async (url: string) => {
      asked.push(url);
      return sites[url] ?? null;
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

  it("tells PNG and JPEG from everything else by their bytes", () => {
    expect(rasterIconType(PNG)).toBe("image/png");
    expect(rasterIconType(JPEG)).toBe("image/jpeg");
    expect(rasterIconType(SVG)).toBeNull();
    expect(rasterIconType(Buffer.from("GIF89a..........."))).toBeNull();
  });

  it("asks the game's site once, then serves its own copy for a week", async () => {
    const icon = "https://game.example/icon.png";
    const id = await addGame(icon);
    const site = thirdParty({ [icon]: PNG });

    const first = await readGameIcon(id, { ...site, now: () => T0 });
    expect(first).toEqual({ contentType: "image/png", body: PNG });
    expect(site.asked).toEqual([icon]);

    // The site changes its icon; inside the week we still serve our copy.
    site.sites[icon] = PNG_2;
    const later = await readGameIcon(id, { ...site, now: () => T0 + GAME_ICON_TTL_MS - 1 });
    expect(later?.body).toEqual(PNG);
    expect(site.asked).toHaveLength(1);

    const afterAWeek = await readGameIcon(id, { ...site, now: () => T0 + GAME_ICON_TTL_MS });
    expect(afterAWeek?.body).toEqual(PNG_2);
    expect(site.asked).toHaveLength(2);
  });

  it("keeps serving the old copy when a refresh fails, and retries in an hour", async () => {
    const icon = "https://flaky.example/icon.jpg";
    const id = await addGame(icon);
    const site = thirdParty({ [icon]: JPEG });
    await readGameIcon(id, { ...site, now: () => T0 });

    site.sites[icon] = null;
    const stale = T0 + 8 * DAY;
    const down = await readGameIcon(id, { ...site, now: () => stale });
    expect(down).toEqual({ contentType: "image/jpeg", body: JPEG });
    const asksWhileDown = site.asked.length;

    // Inside the hour the dead site is not asked again.
    const again = await readGameIcon(id, { ...site, now: () => stale + GAME_ICON_RETRY_MS - 1 });
    expect(again?.body).toEqual(JPEG);
    expect(site.asked).toHaveLength(asksWhileDown);

    site.sites[icon] = PNG;
    const back = await readGameIcon(id, { ...site, now: () => stale + GAME_ICON_RETRY_MS });
    expect(back).toEqual({ contentType: "image/png", body: PNG });
  });

  it("falls back to Google's favicon when the game's icon is not a PNG or JPEG", async () => {
    const icon = "https://vector.example/icon.svg";
    const id = await addGame(icon);
    const google = `https://www.google.com/s2/favicons?domain=game${nextGame}.example&sz=128`;
    const site = thirdParty({ [icon]: SVG, [google]: PNG });

    expect((await readGameIcon(id, { ...site, now: () => T0 }))?.body).toEqual(PNG);
    expect(site.asked).toEqual([icon, google]);
  });

  it("remembers 'no icon' for an hour, not a week", async () => {
    const id = await addGame(null);
    const site = thirdParty({});

    expect(await readGameIcon(id, { ...site, now: () => T0 })).toBeNull();
    const asks = site.asked.length;
    expect(asks).toBe(1);
    expect(await readGameIcon(id, { ...site, now: () => T0 + GAME_ICON_RETRY_MS - 1 })).toBeNull();
    expect(site.asked).toHaveLength(asks);
    await readGameIcon(id, { ...site, now: () => T0 + GAME_ICON_RETRY_MS });
    expect(site.asked.length).toBeGreaterThan(asks);
  });

  it("asks nobody about a game that does not exist", async () => {
    const site = thirdParty({});
    const missing = "00000000-0000-4000-8000-999999999999";
    expect(await readGameIcon(missing, { ...site, now: () => T0 })).toBeNull();
    expect(site.asked).toEqual([]);
  });

  it("serves the copy from GET /v1/game-icons/:gameId without a session", async () => {
    const icon = "https://route.example/icon.png";
    const id = await addGame(icon);
    await readGameIcon(id, thirdParty({ [icon]: PNG }));

    const app = new Hono().route("/v1/game-icons", gameIconRoutes);
    const res = await app.request(`/v1/game-icons/${id}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PNG);
    expect((await app.request("/v1/game-icons/not-a-uuid")).status).toBe(404);
  });
});
