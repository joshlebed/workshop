// Pure copy for the post-accept games step (no RN imports so vitest can load
// it). The caption names whoever actually plays the games on screen: the feed
// omits games the viewer already has, so the new friend can be absent from
// every row (all of theirs are already added) while a person the viewer just
// requested supplies the whole list.

interface Player {
  userId: string;
  displayName: string | null;
}

export function postAcceptGamesCopy({
  friend,
  games,
}: {
  friend: Player;
  games: readonly { friends: readonly Player[] }[];
}): { caption: string; singlePlayer: boolean } {
  const players = new Map<string, Player>();
  for (const game of games) {
    for (const player of game.friends) players.set(player.userId, player);
  }
  const others = [...players.values()].filter((p) => p.userId !== friend.userId);
  const friendPlays = players.has(friend.userId) || others.length === 0;
  const name = friend.displayName?.trim() || "Your friend";
  const tail = "add any to your home.";

  if (friendPlays && others.length === 0) {
    return { caption: `${name} plays these — ${tail}`, singlePlayer: true };
  }
  if (friendPlays) {
    return {
      caption: `What ${name} and the people you added play — ${tail}`,
      singlePlayer: false,
    };
  }
  const [only] = others;
  if (others.length === 1 && only) {
    const otherName = only.displayName?.trim() || "Someone you added";
    return { caption: `${otherName} plays these — ${tail}`, singlePlayer: true };
  }
  return { caption: `What the people you added play — ${tail}`, singlePlayer: false };
}
