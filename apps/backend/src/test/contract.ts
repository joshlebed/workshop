// Holds route responses to the schemas the clients parse them with.
//
//   holdToGameContracts(gameRoutes); // once, at the top of a test file
//
// The client's reading is lenient: it drops, replaces or fills in what it
// can't read, so a wrong field would pass unnoticed. Here the parsed result
// must equal the body, so each of those is a failing test, including a field
// the server sends and the schema doesn't name.

import {
  addGameResponseSchema,
  applyScorePickResponseSchema,
  clearGameScoreResponseSchema,
  gameDetailResponseSchema,
  gameLeaderboardResponseSchema,
  gamesResponseSchema,
  sendGameNudgeResponseSchema,
  setGameScoreSpecResponseSchema,
  setScoreNoteResponseSchema,
  upsertGameScoreResponseSchema,
} from "@workshop/shared/games";
import type { Hono } from "hono";
import { expect } from "vitest";
import type { z } from "zod";

/** The body as the client reads it, after checking that nothing was lost. */
export function expectContract<S extends z.ZodType>(schema: S, body: unknown): z.output<S> {
  const parsed = schema.parse(body);
  expect(parsed).toStrictEqual(body);
  return parsed;
}

const ID = "[0-9a-f]{8}-[0-9a-f-]{27}";
const GAME_CONTRACTS: ReadonlyArray<[method: string, path: RegExp, schema: z.ZodType]> = [
  ["GET", /^\/$/, gamesResponseSchema],
  ["GET", new RegExp(`^/${ID}$`), gameDetailResponseSchema],
  ["GET", new RegExp(`^/${ID}/leaderboard$`), gameLeaderboardResponseSchema],
  ["POST", /^\/$/, addGameResponseSchema],
  ["POST", new RegExp(`^/${ID}/restore$`), addGameResponseSchema],
  ["POST", new RegExp(`^/${ID}/nudges$`), sendGameNudgeResponseSchema],
  ["PUT", new RegExp(`^/${ID}/score-spec$`), setGameScoreSpecResponseSchema],
  ["PUT", new RegExp(`^/${ID}/scores$`), upsertGameScoreResponseSchema],
  ["DELETE", new RegExp(`^/${ID}/scores/[^/]+$`), clearGameScoreResponseSchema],
  ["PUT", new RegExp(`^/${ID}/scores/[^/]+/note$`), setScoreNoteResponseSchema],
  ["POST", new RegExp(`^/${ID}/scores/[^/]+/pick$`), applyScorePickResponseSchema],
];

/** Every 2xx answer these routes give in this file must match its schema. */
export function holdToGameContracts(gameRoutes: Hono): void {
  const request = gameRoutes.request;
  gameRoutes.request = async (input, init, ...rest) => {
    const res = await request(input, init, ...rest);
    const path = new URL(String(input), "http://test").pathname;
    const method = init?.method ?? "GET";
    const contract = GAME_CONTRACTS.find(([m, pattern]) => m === method && pattern.test(path));
    if (contract && res.ok) expectContract(contract[2], await res.clone().json());
    return res;
  };
}
