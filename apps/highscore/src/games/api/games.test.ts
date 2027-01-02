import { beforeEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";

// The transport has its own tests; here it only parses the next body.
const next = vi.hoisted(() => ({ body: undefined as unknown }));
vi.mock("@workshop/api-client/api", () => ({
  apiRequestParsed: async ({ schema }: { schema: z.ZodType }) => schema.parse(next.body),
}));

import { fetchMyGames } from "./games";

const DAY = "2026-12-20";
const AT = "2026-12-20T12:00:00.000Z";
const INVITE = "00000000-0000-4000-8000-0000000000aa";

function invited(change: { gameId?: string; standings?: object; entry?: object } = {}) {
  return {
    gameId: change.gameId ?? "game-1",
    game: {
      id: "game-1",
      url: "https://example.test",
      normalizedUrl: "example.test",
      title: "Example",
      scoreDirection: "asc",
      createdAt: AT,
    },
    standings: {
      periodKey: DAY,
      viewerHasPlayed: false,
      entries: [{ userId: "user-2", scoreRaw: "3/6", inviteId: INVITE, ...change.entry }],
      ...change.standings,
    },
  };
}

describe("fetchMyGames", () => {
  beforeEach(() => {
    next.body = undefined;
  });

  it.each([
    ["an unanswered invitation", invited(), 1],
    ["a game that isn't the one it names", invited({ gameId: "game-2" }), 0],
    ["another day", invited({ standings: { periodKey: "2026-12-19" } }), 0],
    ["a day already played", invited({ standings: { viewerHasPlayed: true } }), 0],
    ["an invitation id that isn't one", invited({ entry: { inviteId: "../me" } }), 0],
  ])("shows %s outside My Games accordingly", async (_label, game, shown) => {
    next.body = { periodKey: DAY, games: [], invitedGames: [game] };
    expect((await fetchMyGames(DAY, "token")).invitedGames).toHaveLength(shown);
  });

  it("has no invited games from a server that doesn't send any", async () => {
    next.body = { periodKey: DAY, games: [] };
    expect((await fetchMyGames(DAY, "token")).invitedGames).toBeUndefined();
  });
});
