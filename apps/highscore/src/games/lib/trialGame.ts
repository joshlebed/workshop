// The game being tried today: Play on a game outside My Games is remembered on
// this device until the puzzle day ends, so the Games home can lead back to it
// ("Trying today"). One at a time, the last one played. Pure, so the rules are
// tested without a renderer; `state/trialGame.ts` stores it.

import type { Game } from "@workshop/shared/games";
import { z } from "zod";
import { type PendingScore, targets } from "./pendingScores";

/** Device-cache key (one account's; cleared on every way out of an account). */
export const TRIAL_GAME_KEY = "games.trial";

const trialGame = z.object({ id: z.string().min(1), title: z.string(), url: z.string() });
const stored = z.object({ userId: z.string(), day: z.string(), game: trialGame });

export type TrialGame = z.infer<typeof trialGame>;

export function serializeTrialGame(
  owner: { userId: string; day: string },
  game: Pick<Game, "id" | "title" | "url">,
): string {
  const { id, title, url } = game;
  return JSON.stringify({ ...owner, game: { id, title, url } });
}

/** The stored trial, when it is this account's and from today. */
export function readTrialGame(
  raw: string | null,
  userId: string | undefined,
  today: string,
): TrialGame | null {
  if (!raw || !userId) return null;
  try {
    const parsed = stored.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    const { data } = parsed;
    return data.userId === userId && data.day === today ? data.game : null;
  } catch {
    return null;
  }
}

/** A post on its way out, which adds the game: nothing is left to try or to add. */
export function isBeingAdded(
  game: Pick<Game, "id" | "url">,
  pending: readonly PendingScore[],
): boolean {
  return pending.some((write) => write.kind === "post" && targets(write, game.id, game.url));
}

/**
 * Play on a game's page starts a trial unless the game is already in My Games,
 * is being added, or has my score for today (then there is nothing to come
 * back to).
 */
export function playStartsTrial(input: {
  inLibrary: boolean;
  beingAdded: boolean;
  postedToday: boolean;
}): boolean {
  return !input.inLibrary && !input.beingAdded && !input.postedToday;
}
