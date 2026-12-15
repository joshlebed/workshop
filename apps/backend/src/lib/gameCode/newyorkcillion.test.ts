// Regression for feedback e76d6e18 (Dec 2026): Newyorkcillion ranked by points
// but its recap dropped them, so boards and challenge messages showed only the
// percentile, niche score and emoji. The recap must carry all four, and the
// value the board ranks on must not move.

import { rankEntries } from "@workshop/shared/ranking";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runFormat, runParse, shutdownGameCodeSandbox } from "./runtime.js";
import { SCORECARDS } from "./scorecards.js";

beforeAll(() => {
  process.env.DATABASE_URL = "postgres://test";
  process.env.SESSION_SECRET = "x".repeat(48);
});

afterAll(async () => {
  await shutdownGameCodeSandbox();
});

const card = SCORECARDS.find((c) => c.ref === "newyorkcillion.com");
if (!card) throw new Error("newyorkcillion.com scorecard missing");
const { parse, format } = card;

const HIGH = "Newyorkcillion #12\n295 pts · top 7% · niche 80/100\n📸🚇🗽⭐📸🚇🚇";
const LOW =
  "Newyorkcillion #13\n165 pts · top 52% · niche 52/100\n📸⭐📦🧳📸🚇🧳\nhttps://www.newyorkcillion.com/r/13";

describe("Newyorkcillion recap", () => {
  it("shows points, percentile, niche score and emoji", async () => {
    const result = await runFormat(format, LOW);
    expect(result).toEqual({
      kind: "summary",
      text: "165 pts · top 52% · niche 52/100\n📸⭐📦🧳📸🚇🧳",
    });
    const text = result.kind === "summary" ? result.text : "";
    for (const part of ["165 pts", "top 52%", "niche 52/100", "📸⭐📦🧳📸🚇🧳"]) {
      expect(text).toContain(part);
    }
    expect(text).not.toContain("http");
  });

  it("shows the points alone when the share has no stats line", async () => {
    expect(await runFormat(format, "Newyorkcillion #14\n0 pts")).toEqual({
      kind: "summary",
      text: "0 pts",
    });
  });

  it("keeps reading and ranking on the points", async () => {
    const values = [];
    for (const raw of [LOW, HIGH, "Newyorkcillion #14\n0 pts"]) {
      const parsed = await runParse(parse, raw);
      if (parsed.kind !== "score") throw new Error(JSON.stringify(parsed));
      values.push(parsed.value);
    }
    expect(values).toEqual([165, 295, 0]);

    const ranked = rankEntries(
      values.map((scoreValue, i) => ({ id: i, scoreValue, parseStatus: "score" })),
      "desc",
    );
    expect(ranked.map((e) => [e.scoreValue, e.rank])).toEqual([
      [295, 1],
      [165, 2],
      [0, 3],
    ]);
  });
});
