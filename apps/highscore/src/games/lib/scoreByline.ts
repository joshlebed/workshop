import type { GameStandingsEntry } from "@workshop/shared/games";

export type ScoreIdentity = Pick<
  GameStandingsEntry,
  "userId" | "displayName" | "avatarVersion" | "playedWith" | "viaTeammate"
>;

type Player = NonNullable<ScoreIdentity["playedWith"]>[number];

// Presentation only. Keep the original entry for rank, permissions and the
// single conversation shared by the entire group.
export function scoreByline(entry: ScoreIdentity): [Player, ...Player[]] {
  const teammates = entry.playedWith ?? [];
  if (entry.viaTeammate && teammates[0]) {
    return [teammates[0], entry, ...teammates.slice(1)];
  }
  return [entry, ...teammates];
}
