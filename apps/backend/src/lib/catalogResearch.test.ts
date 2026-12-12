// PGlite test for the catalog research read: counts by read status, distinct
// share texts with unread / picked ones first, and the public version of a
// share that may go into the repo.

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it, vi } from "vitest";

let testDb: ReturnType<typeof drizzle>;
vi.mock("../db/client.js", () => ({ getDb: () => testDb }));

import { anonymizeShareText, findResearchGames, researchGame } from "./catalogResearch.js";

const u1 = "00000000-0000-4000-8000-0000000000a1";
const u2 = "00000000-0000-4000-8000-0000000000a2";
const u3 = "00000000-0000-4000-8000-0000000000a3";

async function exec(query: string, params: unknown[] = []) {
  const client = (testDb as unknown as { $client: PGlite }).$client;
  return (await client.query<Record<string, string>>(query, params)).rows;
}

describe("anonymizeShareText", () => {
  it("keeps hosts and plain path words, replaces tokens, drops queries and handles", () => {
    expect(anonymizeShareText("Plain #55 ✈️ 3,296 m\nhttps://jetish.com/c/CSTD9J")).toBe(
      "Plain #55 ✈️ 3,296 m\nhttps://jetish.com/c/ABC123",
    );
    expect(anonymizeShareText("https://example.com/play/daily/2026-11-06?ref=abc#x")).toBe(
      "https://example.com/play/daily/ABC123",
    );
    expect(anonymizeShareText("https://dailymail.com/games/game/index.html")).toBe(
      "https://dailymail.com/games/game/index.html",
    );
    expect(anonymizeShareText("beat that @joshy_99 (and @sam)")).toBe(
      "beat that @player (and @player)",
    );
    expect(anonymizeShareText("Wordle 1,234 4/6")).toBe("Wordle 1,234 4/6");
  });
});

describe("researchGame", () => {
  beforeAll(async () => {
    process.env.STAGE = "local";
    process.env.DATABASE_URL = "postgres://test";
    process.env.SESSION_SECRET = "x".repeat(32);
    testDb = drizzle(new PGlite());
    await migrate(testDb, { migrationsFolder: "./drizzle" });
    await exec(
      `INSERT INTO users (id, email, display_name) VALUES ($1,'a@x.com','A'), ($2,'b@x.com','B'), ($3,'c@x.com','C')`,
      [u1, u2, u3],
    );
    const [game] = await exec(
      `INSERT INTO games (normalized_url, url, title) VALUES ('dimes.example', 'https://dimes.example', 'Dimes') RETURNING id`,
    );
    await exec(`INSERT INTO user_games (user_id, game_id) VALUES ($1, $3), ($2, $3)`, [
      u1,
      u2,
      game?.id,
    ]);
    const score = (user: string, day: string, raw: string, status: string | null, extra = "") =>
      exec(
        `INSERT INTO game_scores (game_id, user_id, period_key, score_raw, parse_status, score_value, score_source, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now() - ($8 || ' days')::interval)`,
        [
          game?.id,
          user,
          day,
          raw,
          status,
          status === "score" ? 158.3 : null,
          extra || (status ? "parsed" : null),
          day === "2026-12-10" ? "1" : "2",
        ],
      );
    await score(u1, "2026-12-10", "Dimes No. 4 158.3", "score");
    await score(u2, "2026-12-10", "Dimes No. 4 158.3", "score");
    await score(u3, "2026-12-10", "Dimes No. 4 ★★ 97.0 https://qb.example/r/XY12", "failed");
    await score(u1, "2026-12-09", "Dimes No. 3 88.1", "score", "picked");
  });

  it("counts reads, and lists distinct texts with unread and picked first", async () => {
    const { found, missing } = await findResearchGames(["dimes.example", "nope.example"]);
    expect(missing).toEqual(["nope.example"]);
    const game = found[0];
    if (!game) throw new Error("game not found");
    const r = await researchGame(game, { samples: 10 });
    expect(r.players).toBe(2);
    expect(r.scores).toEqual({
      total: 4,
      inWindow: 4,
      byStatus: { score: 3, failed: 1 },
      picked: 1,
    });
    expect(r.samples.map((s) => [s.text, s.rows, s.status, s.source])).toEqual([
      ["Dimes No. 4 ★★ 97.0 https://qb.example/r/XY12", 1, "failed", "parsed"],
      ["Dimes No. 3 88.1", 1, "score", "picked"],
      ["Dimes No. 4 158.3", 2, "score", "parsed"],
    ]);
    expect(r.samples[0]?.publicText).toBe("Dimes No. 4 ★★ 97.0 https://qb.example/r/ABC123");
    expect(JSON.stringify(r)).not.toContain(u1);
  });
});
