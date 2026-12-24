import type postgres from "postgres";
import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/logger.js", () => ({ logger: { warn: vi.fn() } }));

const { createDbRouter } = await import("./router.js");

const refused = (code: string) => Object.assign(new Error("does not exist"), { code });

/** A fake postgres-js client whose statements run `behave`. */
function fakeClient(name: string, state: { moved: boolean }, behave: () => unknown = () => name) {
  const statements: string[] = [];
  const run = async (query: string) => {
    if (query.includes("pg_namespace")) return state.moved ? [{ ok: 1 }] : [];
    statements.push(query);
    if (state.moved) throw refused("42P01");
    return behave();
  };
  const client = {
    options: { parsers: {}, serializers: {} },
    unsafe: (query: string) => {
      const result = run(query);
      // The router reads either the rows or `.values()`, never both.
      result.catch(() => {});
      return Object.assign(result, { values: () => result });
    },
    begin: async (callback: (tx: unknown) => Promise<unknown>) => callback(client),
    end: vi.fn(async () => {}),
  };
  return { client: client as unknown as postgres.Sql, statements };
}

describe("createDbRouter", () => {
  it("stays on the primary while it holds the data", async () => {
    const primary = fakeClient("primary", { moved: false });
    const standby = fakeClient("standby", { moved: false });
    const router = createDbRouter(primary.client, standby.client);
    expect(await router.client.unsafe("select a")).toBe("primary");
    expect(await router.client.unsafe("select b").values()).toBe("primary");
    expect(standby.statements).toEqual([]);
  });

  it("runs a refused statement once on the standby, then stays there", async () => {
    const primary = fakeClient("primary", { moved: true });
    const standby = fakeClient("standby", { moved: false });
    const router = createDbRouter(primary.client, standby.client);
    expect(await router.client.unsafe("insert a")).toBe("standby");
    expect(await router.client.unsafe("insert b").values()).toBe("standby");
    expect(primary.statements).toEqual(["insert a"]);
    expect(standby.statements).toEqual(["insert a", "insert b"]);
  });

  it("re-runs a whole transaction, even when drizzle wrapped the refusal", async () => {
    const primary = fakeClient("primary", { moved: true });
    const standby = fakeClient("standby", { moved: false });
    const router = createDbRouter(primary.client, standby.client);
    const callback = vi.fn(async (tx: postgres.TransactionSql) => {
      try {
        await tx.unsafe("insert a");
        return await tx.unsafe("insert b");
      } catch (cause) {
        throw new Error("Failed query", { cause });
      }
    });
    expect(await router.client.begin(callback)).toBe("standby");
    expect(callback).toHaveBeenCalledTimes(2);
    expect(standby.statements).toEqual(["insert a", "insert b"]);
  });

  it("follows a hand-back", async () => {
    const first = { moved: true };
    const second = { moved: false };
    const primary = fakeClient("primary", first);
    const standby = fakeClient("standby", second);
    const router = createDbRouter(primary.client, standby.client);
    expect(await router.client.unsafe("a")).toBe("standby");
    first.moved = false;
    second.moved = true;
    expect(await router.client.unsafe("b")).toBe("primary");
  });

  it("moves once when concurrent statements are all refused", async () => {
    const primary = fakeClient("primary", { moved: true });
    const standby = fakeClient("standby", { moved: false });
    const router = createDbRouter(primary.client, standby.client);
    const all = await Promise.all(["a", "b", "c"].map((q) => router.client.unsafe(q)));
    expect(all).toEqual(["standby", "standby", "standby"]);
    expect(router.activeIndex()).toBe(1);
  });

  it.each([
    ["a missing table without the fence", "42P01"],
    ["a constraint violation", "23505"],
    ["a dropped connection, whose write may have landed", "CONNECTION_CLOSED"],
  ])("never re-runs after %s", async (_label, code) => {
    const primary = fakeClient("primary", { moved: false }, () => {
      throw refused(code);
    });
    const standby = fakeClient("standby", { moved: false });
    const router = createDbRouter(primary.client, standby.client);
    await expect(Promise.resolve(router.client.unsafe("insert a"))).rejects.toMatchObject({ code });
    expect(standby.statements).toEqual([]);
  });

  it("gives up when both databases are fenced", async () => {
    const primary = fakeClient("primary", { moved: true });
    const standby = fakeClient("standby", { moved: true });
    const router = createDbRouter(primary.client, standby.client);
    await expect(Promise.resolve(router.client.unsafe("a"))).rejects.toMatchObject({
      code: "42P01",
    });
    expect(primary.statements.length + standby.statements.length).toBe(3);
  });
});
