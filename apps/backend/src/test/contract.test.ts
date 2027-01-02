import { optional, orElse, rows } from "@workshop/shared/lenient";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { expectContract } from "./contract.js";

const schema = z.object({
  games: rows(z.object({ id: z.string() })),
  order: orElse(z.enum(["asc", "desc"]), "desc"),
  unit: optional(z.string()),
});
const body = { games: [{ id: "a" }], order: "asc" };

describe("expectContract", () => {
  it("passes a body the client reads whole", () => {
    expect(expectContract(schema, body)).toEqual(body);
  });

  it.each([
    ["a field the schema doesn't name", { ...body, added: 1 }],
    ["a dropped row", { ...body, games: [{ id: "a" }, { id: 2 }] }],
    ["a replaced value", { ...body, order: "random" }],
    ["a missing value the client fills in", { games: body.games }],
    ["a body the client refuses", { ...body, games: null }],
  ])("fails on %s", (_label, wrong) => {
    expect(() => expectContract(schema, wrong)).toThrow();
  });
});
