import { describe, expect, it } from "vitest";
import { loadDigestLogCounts, toFailureCounts, toRefusedCounts } from "./digestLogCounts.js";

describe("digest log counts", () => {
  it("keeps only watched messages, most frequent first", () => {
    expect(
      toFailureCounts([
        { msg: "db connection retry", n: "2" },
        { msg: "openai call failed", n: "9" },
        { msg: "request", n: "4000" },
        { msg: "nudge push failed", n: "3" },
      ]),
    ).toEqual([
      { label: "openai call failed", count: 9 },
      { label: "db connection retry", count: 2 },
    ]);
  });

  it("sums refused requests into the watched groups", () => {
    expect(
      toRefusedCounts([
        { status: "400", rt: "/v1/games/score-preview", n: "13" },
        { status: "400", rt: "/v1/games/:id/scores/preview", n: "12" },
        { status: "400", rt: "/v1/games", n: "8" },
        { status: "400", rt: "/v1/games/:id/scores", n: "2" },
        { status: "429", rt: "/v1/games/:id/nudges", n: "1" },
        { status: "404", rt: "/v1/challenge-links/:token", n: "4" },
        { status: "404", rt: "/v1/users/:id/avatar", n: "3322" },
        { status: "401", rt: "/v1/games/*", n: "266" },
      ]),
    ).toEqual([
      { label: "score preview refused (400)", count: 25 },
      { label: "add game refused (400)", count: 8 },
      { label: "score post refused (400)", count: 2 },
      { label: "rate limited (429)", count: 1 },
      { label: "dead share or challenge link (404)", count: 4 },
    ]);
  });

  it("runs both queries over the given window", async () => {
    const start = new Date("2026-12-07T05:00:00Z");
    const end = new Date("2026-12-08T05:00:00Z");
    const seen: { start: Date; end: Date }[] = [];
    const counts = await loadDigestLogCounts({ start, end }, async (args) => {
      seen.push({ start: args.start, end: args.end });
      return args.queryString.includes("by msg")
        ? [{ msg: "jev call failed", n: "1" }]
        : [{ status: "429", rt: "/v1/x", n: "2" }];
    });
    expect(seen).toEqual([
      { start, end },
      { start, end },
    ]);
    expect(counts).toEqual({
      failures: [{ label: "jev call failed", count: 1 }],
      refused: [{ label: "rate limited (429)", count: 2 }],
    });
  });
});
