// Pure layout of the post-accept games step (no RN imports so vitest can load
// it). The step is about one person, the new friend, and has three outcomes:
// games of theirs to add, nothing to add because the two share them all, or
// the friend has no games.

interface PlayedGame {
  game: { title: string };
  inMyGames: boolean;
}

function titles(games: readonly PlayedGame[]): string {
  const [a, b] = games.map((g) => g.game.title);
  if (games.length === 1) return `${a}`;
  if (games.length === 2) return `${a} and ${b}`;
  return `${a}, ${b} and ${games.length - 2} more`;
}

export function postAcceptGames<G extends PlayedGame>({
  friendName,
  games,
}: {
  friendName: string | null;
  /** The new friend's games, the viewer's own included (`?friend=…&includeOwned=1`). */
  games: readonly G[];
}): {
  /** Which games the two already share, or that the friend has none. */
  caption: string | null;
  /** Heading over the addable games; null when there are none. */
  label: string | null;
  addable: G[];
} {
  const name = friendName?.trim() || "Your friend";
  const shared = games.filter((g) => g.inMyGames);
  const addable = games.filter((g) => !g.inMyGames);
  return {
    caption:
      shared.length > 0
        ? `You both play ${titles(shared)}.`
        : addable.length === 0
          ? `${name} hasn't added any games yet.`
          : null,
    label: addable.length === 0 ? null : shared.length > 0 ? `${name} also plays` : `${name} plays`,
    addable,
  };
}
