import { describe, expect, it } from "vitest";
import { z } from "zod";
import { optional, orElse, parseLeniently, rows } from "./lenient";

const row = z.object({
  id: z.string(),
  order: orElse(z.enum(["asc", "desc"]), "desc"),
  unit: optional(z.enum(["seconds"])),
});
const good = { id: "a", order: "asc", unit: "seconds" };

describe("orElse and optional", () => {
  it("replaces a value from a newer server and counts it", () => {
    const { result, repairs } = parseLeniently(row, { id: "a", order: "random", unit: "metres" });
    expect(result.data).toEqual({ id: "a", order: "desc", unit: undefined });
    expect(repairs).toBe(2);
  });

  it("leaves an absent optional field absent, which is not a repair", () => {
    const { result, repairs } = parseLeniently(row, { id: "a", order: "asc" });
    expect(Object.keys(result.data ?? {})).toEqual(["id", "order"]);
    expect(repairs).toBe(0);
  });
});

describe("rows", () => {
  it("drops the rows it can't read and keeps the order of the rest", () => {
    const { result, repairs } = parseLeniently(rows(row), [good, { ...good, id: 1 }, null, good]);
    expect(result.data).toEqual([good, good]);
    expect(repairs).toBe(2);
  });

  it("fails when asked to and no row could be read, but never for an empty list", () => {
    const strict = rows(row, { failWhenNoneRead: true });
    expect(parseLeniently(strict, []).result.data).toEqual([]);
    expect(parseLeniently(strict, [{}, good]).result.success).toBe(true);
    const failed = parseLeniently(strict, [{}, { id: 7 }]).result;
    expect(failed.error?.issues.map((i) => i.path)).toEqual([[1, "id"]]);
  });

  it("counts from zero on every parse", () => {
    parseLeniently(rows(row), [null, null]);
    expect(parseLeniently(rows(row), [null]).repairs).toBe(1);
  });
});
