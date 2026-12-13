// Every hand-written parser runs in the real sandbox against its examples: a
// block that fails to load, reads a share differently from its reviewed value,
// or reads a text that is not the game's score fails here first.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HANDWRITTEN_PARSERS } from "./handwrittenParsers.js";
import { runParse, shutdownGameCodeSandbox, validateCode } from "./runtime.js";

beforeAll(() => {
  process.env.DATABASE_URL = "postgres://test";
  process.env.SESSION_SECRET = "x".repeat(48);
});

afterAll(async () => {
  await shutdownGameCodeSandbox();
});

describe("hand-written parsers", () => {
  it("names each game once", () => {
    const refs = HANDWRITTEN_PARSERS.map((p) => p.ref);
    expect(new Set(refs).size).toBe(refs.length);
  });

  for (const parser of HANDWRITTEN_PARSERS) {
    it(`${parser.title}: reads every example as reviewed`, async () => {
      const report = await validateCode(
        { parse: parser.parse, format: null },
        parser.examples.map((e) => ({ raw: e.raw, expected: e.expected })),
      );
      expect(report.unavailable).toBe(false);
      expect(report.mismatches).toEqual([]);
    });

    it(`${parser.title}: refuses text that is not its score`, async () => {
      for (const raw of parser.rejects) {
        const result = await runParse(parser.parse, raw);
        expect(result.kind, `${JSON.stringify(raw)} → ${JSON.stringify(result)}`).toBe("failed");
      }
    });
  }
});
