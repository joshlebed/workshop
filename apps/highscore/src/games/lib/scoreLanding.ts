// Where a posted score takes the player: that game's leaderboard, scrolled
// into view once per post. `useScoreWrite` requests a landing for every post,
// whichever surface it came from; the focused Games home or game board uses
// it up. A later refetch, a poll or a note-only edit never makes one.
import type { MyGame } from "@workshop/shared/games";
import { type PendingScore, scoreScope, targets } from "./pendingScores";

export interface ScoreLanding {
  /** The write's lane (`scoreScope`), so its outcome finds this landing. */
  scope: string;
  write: PendingScore;
  /** Null until the server has named a game posted by its link. */
  gameId: string | null;
  /** The server has stored the score. */
  saved: boolean;
  requestedAt: number;
}

export function scoreLanding(write: PendingScore, now: number): ScoreLanding {
  return { scope: scoreScope(write), write, gameId: write.gameId, saved: false, requestedAt: now };
}

/**
 * The landing once the one a screen holds has ended. Compared by its write:
 * the save replaces the object, and a scroll in that moment still holds the
 * one from before it.
 */
export function endedLanding(current: ScoreLanding | null, ended: ScoreLanding) {
  return current?.write === ended.write ? null : current;
}

export function landsOn(landing: ScoreLanding, gameId: string, url?: string): boolean {
  return landing.gameId === gameId || targets(landing.write, gameId, url);
}

/**
 * The tap commits before React Query publishes the pending write. Measuring
 * then would use the standings from before the post.
 */
export function landingShown(landing: ScoreLanding, pending: readonly PendingScore[]): boolean {
  return landing.saved || pending.some((write) => scoreScope(write) === landing.scope);
}

/**
 * The screen opens on cached standings, and the read that follows the save can
 * add friends' newer scores above mine. Hold the place until that read is in.
 */
export function landingDone(landing: ScoreLanding, fetching: boolean): boolean {
  return landing.saved && !fetching;
}

/**
 * What the Games home does with a landing: the card to show now, if it is
 * there, and whether that settles it. A new game is not in the list until the
 * server has added it (its provisional card is pinned above the list, in
 * view), then joins at the bottom.
 */
export function homeLanding(
  landing: ScoreLanding,
  home: {
    games: readonly MyGame[];
    viewDate: string;
    pending: readonly PendingScore[];
    fetching: boolean;
  },
): { gameId: string | null; done: boolean } {
  // Showing another day: this score is not in those standings.
  if (landing.write.periodKey !== home.viewDate) return { gameId: null, done: true };
  const game = landingShown(landing, home.pending)
    ? home.games.find((g) => landsOn(landing, g.gameId, g.game.url))
    : undefined;
  return { gameId: game?.gameId ?? null, done: landingDone(landing, home.fetching) };
}

/**
 * The board's scroll offset: the standings from their top, or as far down as
 * it takes to show my whole row. A row taller than the screen shows its start.
 */
export function boardLandingOffset(board: {
  standingsTop: number;
  rowTop: number;
  rowHeight: number;
  /** Visible height, less whatever floats over its bottom edge. */
  viewport: number;
}): number {
  const { standingsTop, rowTop, rowHeight, viewport } = board;
  return Math.max(0, Math.min(rowTop, Math.max(standingsTop, rowTop + rowHeight - viewport)));
}
