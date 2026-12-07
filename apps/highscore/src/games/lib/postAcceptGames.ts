// Pure layout of the post-accept games step (no RN imports so vitest can load
// it). The step answers two things for someone who just became friends with
// `friend`: where the two of them will now see each other (games both play),
// and what they could add. Addable games are grouped by who plays them, so a
// game is never credited to the wrong person: the new friend's games first,
// then games only the people just requested play.

interface Player {
  userId: string;
  displayName: string | null;
}

interface PlayedGame {
  game: { title: string };
  friends: readonly Player[];
  inMyGames: boolean;
}

export interface PostAcceptSection<G> {
  key: "friend" | "others";
  label: string;
  /** Set when the scores from this group won't show until a request is accepted. */
  note: string | null;
  games: G[];
  /** Several people supply this group, so each row says who plays it. */
  showPlayers: boolean;
}

function titles(games: readonly PlayedGame[]): string {
  const [a, b] = games.map((g) => g.game.title);
  if (games.length === 1) return `${a}`;
  if (games.length === 2) return `${a} and ${b}`;
  return `${a}, ${b} and ${games.length - 2} more`;
}

export function postAcceptGames<G extends PlayedGame>({
  friend,
  games,
  pendingIds,
}: {
  friend: Player;
  /** The `includeOwned` discovery feed across the friend and everyone requested. */
  games: readonly G[];
  /** People whose request is still waiting on them. */
  pendingIds: readonly string[];
}): { caption: string | null; sections: PostAcceptSection<G>[]; addable: G[] } {
  const name = friend.displayName?.trim() || "Your friend";
  const friendPlays = (g: G) => g.friends.some((p) => p.userId === friend.userId);
  const shared = games.filter((g) => g.inMyGames && friendPlays(g));
  const theirs = games.filter((g) => !g.inMyGames && friendPlays(g));
  const others = games.filter((g) => !g.inMyGames && !friendPlays(g));

  const sections: PostAcceptSection<G>[] = [];
  if (theirs.length > 0) {
    sections.push({
      key: "friend",
      label: shared.length > 0 ? `${name} also plays` : `${name} plays`,
      note: null,
      games: theirs,
      showPlayers: false,
    });
  }
  if (others.length > 0) {
    const players = new Map<string, Player>();
    for (const g of others) for (const p of g.friends) players.set(p.userId, p);
    const pending = [...players.keys()].filter((id) => pendingIds.includes(id));
    const [only] = [...players.values()];
    const single = players.size === 1 && only ? only.displayName?.trim() || "Someone" : null;
    sections.push({
      key: "others",
      label: single ? `${single} plays` : "People you added play",
      note:
        pending.length === 0
          ? null
          : single
            ? `You'll see ${single}'s scores once they accept your request.`
            : "You'll see their scores once they accept your request.",
      games: others,
      showPlayers: single === null,
    });
  }

  const caption =
    shared.length > 0
      ? `You both play ${titles(shared)}.`
      : theirs.length === 0
        ? `${name} hasn't added any games yet.`
        : null;
  return { caption, sections, addable: [...theirs, ...others] };
}
