// The writes behind Manage library: move, save a whole order, remove, and the
// Undo of the last two. Each is optimistic on today's cached My Games (the list
// the Games home reads) with a rollback, and they run one at a time in the
// order tapped (a mutation scope), so an Undo tapped while its removal is
// still out lands after it. The list is read again once, after the last edit
// of a run (`settle`).

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type { GamesResponse, MyGame } from "@workshop/shared/games";
import { haptics } from "@workshop/ui";
import { useEffect, useRef } from "react";
import { useToast } from "../../theme";
import { addGame, moveGame, removeGame, restoreGame, setGameOrder } from "../api/games";
import {
  type LibraryMove,
  type LibraryPlace,
  libraryPlace,
  type RemovedGame,
  removedMessage,
  restoredMessage,
  withGameMoved,
  withGameRestored,
  withOrder,
  withoutGame,
} from "../lib/manageLibrary";
import { useGamesRuntime } from "../runtime";
import { useViewDay } from "../state/viewDay";

const SCOPE = { id: "games-library-edits" };
/** Every edit here, so one can tell whether others are still waiting their turn. */
const EDIT_KEY = ["games", "library-edit"] as const;

/** An Undo of a removal, and where the list showed the game once it was back. */
interface Restore {
  removed: RemovedGame;
  place: LibraryPlace | null;
}

interface OrderSave {
  gameIds: string[];
  /** The toast once it is saved. */
  message: string;
  /** This save is itself an Undo: it offers no other. */
  undo?: true;
  /** Runs with the rollback when nothing was saved. */
  onFailed?: () => void;
}

/** `inMyOrder`: the screen shows the whole list in the player's order. */
export function useLibraryEdits(inMyOrder: boolean) {
  const { token } = useGamesRuntime();
  const { today } = useViewDay();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const gamesKey = queryKeys.games.mine(today);
  // Removals whose toast should go away: undone, or refused by the server.
  const retired = useRef(new Set<RemovedGame>());

  // For a toast shown after its edit: the view may have changed since the tap.
  const showsMyOrder = useRef(inMyOrder);
  useEffect(() => {
    showsMyOrder.current = inMyOrder;
  }, [inMyOrder]);
  // Saving a whole order renumbers every position, so from then on the one a
  // removed game carries may not say where it sat.
  const orderSaved = useRef(false);
  // The only save whose Undo (or whose failed Undo's Try again) is still offered.
  const undoable = useRef<OrderSave | null>(null);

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
    // Other days' lists follow the library's order too. Not returned to
    // `onSettled`: the edit would stay pending until the read ended, and hold
    // back the next one in this scope.
    void queryClient.invalidateQueries({ queryKey: ["games", "mine"] });
    if (!membershipChanged.current) return;
    membershipChanged.current = false;
    // So do the catalog's "in My Games" marks.
    void queryClient.invalidateQueries({ queryKey: queryKeys.games.discovery() });
    void queryClient.invalidateQueries({ queryKey: queryKeys.games.catalog });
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

  const orderMutation = useMutation<unknown, Error, OrderSave, { previous: string[] }>({
    mutationKey: EDIT_KEY,
    scope: SCOPE,
    mutationFn: ({ gameIds }) => setGameOrder(gameIds, token),
    onMutate: async ({ gameIds }) => {
      undoable.current = null;
      await queryClient.cancelQueries({ queryKey: gamesKey });
      const current = read();
      if (current) write(withOrder(current, gameIds));
      return { previous: current?.games.map((g) => g.gameId) ?? [] };
    },
    onSuccess: (_data, save, { previous }) => {
      orderSaved.current = true;
      if (save.undo || previous.length === 0) {
        showToast({ message: save.message });
        return;
      }
      undoable.current = save;
      showToast({
        message: save.message,
        actionLabel: "Undo",
        onAction: () =>
          orderMutation.mutate({
            gameIds: previous,
            message: "Your earlier order is back",
            undo: true,
          }),
        isCurrent: () => undoable.current === save,
      });
    },
    onError: (e, save, ctx) => {
      const current = read();
      // By id, not the earlier list: a game removed meanwhile stays removed.
      if (current && ctx) write(withOrder(current, ctx.previous));
      save.onFailed?.();
      const message =
        e instanceof ApiError && e.status === 404
          ? "Couldn't save that order yet. Try again in a few minutes."
          : errorMessage(e, "Couldn't save that order");
      if (!save.undo) {
        showToast({ message, tone: "danger" });
        return;
      }
      // The earlier order is only in this save, so it stays until it is sent
      // again, closed, or another order is saved.
      undoable.current = save;
      showToast({
        message,
        tone: "danger",
        durationMs: 0,
        actionLabel: "Try again",
        onAction: () => orderMutation.mutate(save),
        isCurrent: () => undoable.current === save,
      });
    },
    onSettled: settle,
  });

  /** False when the game is back but could not be put in its place. */
  const moveToPlace = async (gameId: string, place: LibraryPlace | null) => {
    if (!place) return true;
    try {
      await moveGame(gameId, place, token);
      return true;
    } catch {
      return false;
    }
  };

  const restoreMutation = useMutation<boolean, Error, Restore>({
    mutationKey: EDIT_KEY,
    scope: SCOPE,
    mutationFn: async ({ removed: { game }, place }) => {
      try {
        await restoreGame(game.gameId, { position: game.position, addedAt: game.addedAt }, token);
      } catch (e) {
        // A server from before the restore call: add the game again and move
        // it back to its place (it gets a new date added).
        if (!(e instanceof ApiError) || e.status !== 404) throw e;
        await addGame(game.game.url, token);
        return moveToPlace(game.gameId, place);
      }
      return orderSaved.current ? moveToPlace(game.gameId, place) : true;
    },
    onSuccess: (inPlace, { removed: { game } }) => {
      // A number means nothing in a sorted or narrowed list.
      const at =
        inPlace && showsMyOrder.current
          ? (read()?.games.findIndex((g) => g.gameId === game.gameId) ?? -1)
          : -1;
      showToast({ message: restoredMessage(game.game.title, at) });
    },
    onError: (e, { removed }) => {
      const current = read();
      if (current) write(withoutGame(current, removed.game.gameId).list);
      showToast({ message: errorMessage(e, "Couldn't put that game back"), tone: "danger" });
    },
    onSettled: settle,
  });

  const restore = (removed: RemovedGame) => {
    retired.current.add(removed);
    membershipChanged.current = true;
    void queryClient.cancelQueries({ queryKey: gamesKey });
    // Its place is taken now, from the list on screen: by the time the
    // request runs, the list may have been read again without the game.
    let place: LibraryPlace | null = null;
    const current = read();
    if (current) {
      const list = withGameRestored(current, removed);
      write(list);
      place = libraryPlace(list.games, removed.game.gameId);
    }
    restoreMutation.mutate({ removed, place });
  };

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
    /**
     * Makes `gameIds` the player's order. The toast's Undo puts the earlier
     * one back; `onFailed` runs with the rollback when nothing was saved.
     */
    saveOrder: (gameIds: string[], message: string, onFailed: () => void) =>
      orderMutation.mutate({ gameIds, message, onFailed }),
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
        onAction: () => restore(removed),
        isCurrent: () => !retired.current.has(removed),
      });
    },
  };
}
