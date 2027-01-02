// Whose score is whose on one game's board. A shared score has one row that
// several players have credit for (`hasScoreCredit`), and only `entry.userId`
// owns it, so never compare `entry.userId` with the viewer to ask "have I
// played?". Pure and tested.

import { type GameStandingsEntry, hasScoreCredit } from "@workshop/shared/games";

type ViewerId = string | null | undefined;

/** The viewer's row (own or shared) and its result text, when it has one. */
export function viewerScore(
  entries: readonly GameStandingsEntry[],
  viewerId: ViewerId,
): { myEntry: GameStandingsEntry | undefined; myScore: string | null } {
  const myEntry = entries.find((e) => hasScoreCredit(e, viewerId));
  return { myEntry, myScore: myEntry?.scoreRaw || null };
}

/** Friends with a row of their own: a stranger shown through a teammate is not one. */
export function friendsOnBoard(
  entries: readonly GameStandingsEntry[],
  viewerId: ViewerId,
): GameStandingsEntry[] {
  return entries.filter((e) => !e.viaTeammate && !hasScoreCredit(e, viewerId));
}
