// The writes behind Manage library: move, remove and the Undo that puts a
// removed game back. Each is optimistic on today's cached My Games (the list
// the Games home reads) with a rollback, and they run one at a time in the
// order tapped (a mutation scope), so an Undo tapped while its removal is
// still out lands after it. The list is read again once, after the last edit
// of a run (`settle`).

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type { GamesResponse, MyGame } from "@workshop/shared/games";
import { haptics } from "@workshop/ui";
import { useRef } from "react";
import { useToast } from "../../theme";
import { addGame, moveGame, removeGame, restoreGame } from "../api/games";
import {
  type LibraryMove,
  type RemovedGame,
  removedMessage,
  withGameMoved,
  withGameRestored,
  withoutGame,
} from "../lib/manageLibrary";
import { useGamesRuntime } from "../runtime";
import { useViewDay } from "../state/viewDay";

const SCOPE = { id: "games-library-edits" };
/** Every edit here, so one can tell whether others are still waiting their turn. */
const EDIT_KEY = ["games", "library-edit"] as const;

export function useLibraryEdits() {
  const { token } = useGamesRuntime();
  const { today } = useViewDay();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const gamesKey = queryKeys.games.mine(today);
  // Removals whose toast should go away: undone, or refused by the server.
  const retired = useRef(new Set<RemovedGame>());

  const read = () => queryClient.getQueryData<GamesResponse>(gamesKey);
  const write = (next: GamesResponse) => queryClient.setQueryData<GamesResponse>(gamesKey, next);
  // An edit since the last read changed which games are in the library, not
  // only their order.
  const membershipChanged = useRef(false);
  // Reads the list again after the last edit of a run, never between two. The
  // server's list lacks the edits still waiting their turn, so a read in
  // between put a row just dragged or removed back until its own request
  // ended, and took away the place an Undo restores to.
  const settle = () => {
    // This edit still counts as pending while its callbacks run.
    if (queryClient.isMutating({ mutationKey: EDIT_KEY }) > 1) return;
    // Other days' lists follow the library's order too.
    queryClient.invalidateQueries({ queryKey: ["games", "mine"] });
    if (!membershipChanged.current) return;
    membershipChanged.current = false;
    // So do the catalog's "in My Games" marks.
    queryClient.invalidateQueries({ queryKey: queryKeys.games.discovery() });
    queryClient.invalidateQueries({ queryKey: queryKeys.games.catalog });
  };

  const moveMutation = useMutation<unknown, Error, LibraryMove, { previous?: GamesResponse }>({
    mutationKey: EDIT_KEY,
    scope: SCOPE,
    mutationFn: ({ gameId, beforeGameId, afterGameId }) =>
      moveGame(gameId, { beforeGameId, afterGameId }, token),
    onMutate: async ({ gameId, toIndex }) => {
      await queryClient.cancelQueries({ queryKey: gamesKey });
      const previous = read();
      if (previous) write(withGameMoved(previous, gameId, toIndex));
      return previous ? { previous } : {};
    },
    onError: (e, _move, ctx) => {
      if (ctx?.previous) write(ctx.previous);
      showToast({ message: errorMessage(e, "Couldn't move that game"), tone: "danger" });
    },
    onSettled: settle,
  });

  const restoreMutation = useMutation<unknown, Error, RemovedGame>({
    mutationKey: EDIT_KEY,
    scope: SCOPE,
    mutationFn: async (removed) => {
      const { game } = removed;
      try {
        await restoreGame(game.gameId, { position: game.position, addedAt: game.addedAt }, token);
      } catch (e) {
        // A server from before the restore call: add the game again and move
        // it back to its place (it gets a new date added).
        if (!(e instanceof ApiError) || e.status !== 404) throw e;
        await addGame(game.game.url, token);
        const games = read()?.games ?? [];
        const at = games.findIndex((g) => g.gameId === game.gameId);
        const beforeGameId = games[at - 1]?.gameId ?? null;
        const afterGameId = games[at + 1]?.gameId ?? null;
        if (at >= 0 && (beforeGameId || afterGameId)) {
          await moveGame(game.gameId, { beforeGameId, afterGameId }, token);
        }
      }
    },
    onMutate: async (removed) => {
      membershipChanged.current = true;
      await queryClient.cancelQueries({ queryKey: gamesKey });
      const current = read();
      if (current) write(withGameRestored(current, removed));
    },
    onSuccess: (_data, removed) => {
      const at = read()?.games.findIndex((g) => g.gameId === removed.game.gameId) ?? -1;
      showToast({
        message:
          at >= 0
            ? `${removed.game.game.title} is back at number ${at + 1}`
            : `${removed.game.game.title} is back`,
      });
    },
    onError: (e, removed) => {
      const current = read();
      if (current) write(withoutGame(current, removed.game.gameId).list);
      showToast({ message: errorMessage(e, "Couldn't put that game back"), tone: "danger" });
    },
    onSettled: settle,
  });

  const removeMutation = useMutation<unknown, Error, RemovedGame>({
    mutationKey: EDIT_KEY,
    scope: SCOPE,
    mutationFn: (removed) => removeGame(removed.game.gameId, token),
    onError: (e, removed) => {
      retired.current.add(removed);
      const current = read();
      if (current) write(withGameRestored(current, removed));
      showToast({ message: errorMessage(e, "Couldn't remove that game"), tone: "danger" });
    },
    onSettled: settle,
  });

  return {
    move: (move: LibraryMove) => moveMutation.mutate(move),
    /** Removes at once; the toast's Undo puts the game back where it was. */
    remove: (game: MyGame) => {
      const current = read();
      if (!current) return;
      const { list, removed } = withoutGame(current, game.gameId);
      if (!removed) return;
      // Written before the request so the row is gone on the tap; a refetch
      // that was in flight must not bring it back.
      void queryClient.cancelQueries({ queryKey: gamesKey });
      write(list);
      membershipChanged.current = true;
      haptics.medium();
      removeMutation.mutate(removed);
      showToast({
        message: removedMessage(game.game.title),
        actionLabel: "Undo",
        onAction: () => {
          retired.current.add(removed);
          restoreMutation.mutate(removed);
        },
        isCurrent: () => !retired.current.has(removed),
      });
    },
  };
}
