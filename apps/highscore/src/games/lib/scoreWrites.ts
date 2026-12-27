import type { QueryClient } from "@tanstack/react-query";
import { ApiError, apiErrorCode } from "@workshop/api-client/apiError";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type {
  GameLeaderboardResponse,
  GameStandingsEntry,
  GamesResponse,
  UpsertGameScoreResponse,
} from "@workshop/shared/games";
import { hasScoreCredit, SCORE_CONFLICT_CODE } from "@workshop/shared/games";
import {
  addGame,
  clearGameScore,
  setGameScoreSpec,
  setScoreNote,
  upsertGameScore,
} from "../api/games";
import { applyScorePick } from "../api/teach";
import {
  affects,
  PENDING_SCORES,
  type PendingScore,
  SCORE_WRITES,
  type ScoreBasis,
  scoreScope,
  targets,
} from "./pendingScores";
import { writeBoardStandings, writePostedScore } from "./postedScore";
import { applyScoreNoteToBoard, applyScoreNoteToGames } from "./scoreNotes";

// The first tap can know only the URL. Once the ID is known, keep using
// the first mutation's lane so a correction cannot overtake that post.
export function matchScoreScope(client: QueryClient, write: PendingScore): PendingScore {
  if (!write.gameId) return write;
  const { gameId, periodKey } = write;
  const url = client
    .getQueryData<GamesResponse>(queryKeys.games.mine(periodKey))
    ?.games.find((g) => g.gameId === gameId)?.game.url;
  const previous = client
    .getMutationCache()
    .findAll({ mutationKey: SCORE_WRITES })
    .reverse()
    .map((m) => m.state.variables as PendingScore)
    .find((w) => w.periodKey === periodKey && targets(w, gameId, url));
  return previous ? { ...write, scope: scoreScope(previous) } : write;
}

export function pendingConflict(client: QueryClient, write: PendingScore) {
  for (const m of client.getMutationCache().findAll(PENDING_SCORES).reverse()) {
    const other = m.state.variables as PendingScore;
    if (other.periodKey !== write.periodKey) continue;
    // A move owns its source until the destination has saved and the
    // original has been cleared. Don't delete a newer post in the meantime.
    if (
      (other.kind === "post" && other.moveFrom && other.moveFrom === write.gameId) ||
      (write.kind === "post" && write.moveFrom && affects(other, write.moveFrom))
    )
      return "moving";
    if (scoreScope(other) !== scoreScope(write)) continue;
    if (
      write.kind === "post" &&
      other.kind === "post" &&
      other.scoreRaw === write.scoreRaw &&
      JSON.stringify(other.inviteeIds) === JSON.stringify(write.inviteeIds) &&
      other.note === write.note &&
      !!other.noteSpoiler === !!write.noteSpoiler &&
      !write.moveFrom &&
      JSON.stringify(other.extras?.body.pick) === JSON.stringify(write.extras?.body.pick)
    )
      return "duplicate";
    // A → B → A is an edit, not a double tap.
    break;
  }
  return null;
}

// Read the same game/day the player sees, including in-flight posts and
// clears. A shared result can replace an existing score without a board.
export function scoreAcknowledgement(client: QueryClient, write: PendingScore) {
  if (write.kind !== "post" || write.moveFrom) return null;
  const { gameId, periodKey, viewer } = write;
  for (const mutation of client.getMutationCache().findAll(PENDING_SCORES).reverse()) {
    const prior = mutation.state.variables as PendingScore;
    if (scoreScope(prior) !== scoreScope(write) || prior.kind === "note") continue;
    if (prior.kind === "clear") return "added";
    return prior.kind === "post" && prior.scoreRaw === write.scoreRaw ? null : "updated";
  }
  const board = gameId
    ? client.getQueryData<GameLeaderboardResponse>(queryKeys.games.leaderboard(gameId, periodKey))
    : undefined;
  const game = client
    .getQueryData<GamesResponse>(queryKeys.games.mine(periodKey))
    ?.games.find((g) => targets(write, g.gameId, g.game.url));
  const played = board
    ? board.entries.some((e) => hasScoreCredit(e, viewer.id) && !!e.scoreRaw)
    : game?.standings.viewerHasPlayed;
  return played ? "updated" : "added";
}

/**
 * The player's own row for this game and day as the server last returned it
 * (never the pending overlay): its `updatedAt`, null when they have no score,
 * undefined when no cached read covers it. The newer of the board and the
 * games list wins.
 */
export function observedRevision(
  client: QueryClient,
  write: PendingScore,
): string | null | undefined {
  const own = observedPlay(client, write);
  if (own === undefined) return undefined;
  return own?.userId === write.viewer.id ? (own.updatedAt ?? undefined) : null;
}

export function observedPlay(client: QueryClient, write: PendingScore) {
  const { periodKey, viewer } = write;
  const reads: { entries: GameStandingsEntry[]; at: number }[] = [];
  if (write.gameId) {
    const key = queryKeys.games.leaderboard(write.gameId, periodKey);
    const board = client.getQueryData<GameLeaderboardResponse>(key);
    if (board)
      reads.push({ entries: board.entries, at: client.getQueryState(key)?.dataUpdatedAt ?? 0 });
  }
  const mine = queryKeys.games.mine(periodKey);
  const game = client
    .getQueryData<GamesResponse>(mine)
    ?.games.find((g) => targets(write, g.gameId, g.game.url));
  if (game && game.standings.periodKey === periodKey) {
    reads.push({
      entries: game.standings.entries,
      at: client.getQueryState(mine)?.dataUpdatedAt ?? 0,
    });
  }
  const latest = reads.sort((a, b) => b.at - a.at)[0];
  if (!latest) return undefined;
  return latest.entries.find((e) => hasScoreCredit(e, viewer.id) && !!e.scoreRaw) ?? null;
}

/**
 * Pin the revision a post replaces on the tap. Retry passes the basis the
 * first attempt sent, so a stale retry can never adopt a newer edit's
 * revision. Behind a pending write to the same result the basis is that
 * write's outcome, read when this one runs (the mutation scope orders them).
 */
export function withScoreBasis(client: QueryClient, write: PendingScore): PendingScore {
  if (write.kind !== "post" || write.basis) return write;
  const previous = client
    .getMutationCache()
    .findAll(PENDING_SCORES)
    .reverse()
    .find((m) => {
      const other = m.state.variables as PendingScore;
      return other.kind !== "note" && scoreScope(other) === scoreScope(write);
    });
  return {
    ...write,
    basis: {
      // Without a cached read (e.g. a cold share), create only. An existing
      // result must be reviewed before replacing it.
      updatedAt: observedRevision(client, write) ?? null,
      ...(previous ? { predecessorId: previous.mutationId } : {}),
    },
  };
}

export function scoreConflict(error: unknown): boolean {
  return (
    error instanceof ApiError && error.status === 409 && apiErrorCode(error) === SCORE_CONFLICT_CODE
  );
}

// A later poll, a failed mutation or matching text cannot establish which
// revision the player meant to replace. Trust only a confirmed local write.
function sentBasis(client: QueryClient, basis?: ScoreBasis): string | null {
  if (basis?.predecessorId === undefined) return basis?.updatedAt ?? null;
  const previous = client
    .getMutationCache()
    .findAll({ mutationKey: SCORE_WRITES })
    .find((m) => m.mutationId === basis.predecessorId);
  if (previous?.state.status !== "success") return basis.updatedAt;
  const result = previous.state.data as UpsertGameScoreResponse | undefined;
  // A successful clear returns no score.
  return result?.score.updatedAt ?? null;
}

// Build one mutation per tap. Its scope orders rapid edits of the same
// result without blocking another game/day. It outlives the share route.
export function executeWrite(
  client: QueryClient,
  write: PendingScore,
  token: string,
  onPrepared?: (gameId: string, expectedUpdatedAt: string | null) => void,
) {
  const cache = client.getMutationCache();
  const active = () => cache.findAll(PENDING_SCORES).some((m) => m.state.variables === write);
  const { periodKey, viewer } = write;
  const mine = queryKeys.games.mine(periodKey);
  // Retire pre-write reads before applying the response. In particular a
  // stale poll mustn't land between this write and the background refresh.
  function prepare(gameId: string) {
    const board = queryKeys.games.leaderboard(gameId, periodKey);
    void client.cancelQueries({ queryKey: mine });
    void client.cancelQueries({ queryKey: board });
    return board;
  }
  async function clear(gameId: string) {
    const { standings } = await clearGameScore(gameId, periodKey, token);
    if (!active() || !standings) return;
    prepare(gameId);
    writeBoardStandings(client, gameId, standings);
    client.setQueryData<GamesResponse>(
      mine,
      (list) =>
        list && {
          ...list,
          games: list.games.map((g) => (g.gameId === gameId ? { ...g, standings } : g)),
        },
    );
  }

  async function save(): Promise<UpsertGameScoreResponse | undefined> {
    if (!active()) return;
    if (write.kind === "clear") {
      await clear(write.gameId);
      return;
    }
    if (write.kind === "note") {
      const { gameId } = write;
      const { note, noteSpoiler } = await setScoreNote(
        gameId,
        periodKey,
        write.note,
        token,
        write.noteSpoiler,
      );
      if (!active()) return;
      const target = { gameId, periodKey, userId: viewer.id, noteSpoiler };
      client.setQueryData<GameLeaderboardResponse>(prepare(gameId), (board) =>
        applyScoreNoteToBoard(board, target, note),
      );
      client.setQueryData<GamesResponse>(mine, (list) => applyScoreNoteToGames(list, target, note));
      return;
    }
    const added = write.gameId === null ? await addGame(write.url, token) : undefined;
    const gameId = write.gameId ?? added?.game.id;
    if (!gameId) throw new Error("No game for this score");
    if (write.taught && active()) await setGameScoreSpec(gameId, write.taught, token);
    if (!active()) return;
    const expected = write.kind === "post" ? sentBasis(client, write.basis) : null;
    // Retrying the PUT must not attempt another first teach or game add, and
    // must claim the same revision this attempt did.
    onPrepared?.(gameId, expected);
    const body = write.extras?.body;
    if (write.kind === "fix" && !body?.pick) throw new Error("Pick your score first");
    const result =
      write.kind === "fix" && body?.pick
        ? await applyScorePick(
            gameId,
            periodKey,
            { pick: body.pick, ...(body.overrodeRole ? { overrodeRole: body.overrodeRole } : {}) },
            token,
          )
        : await upsertGameScore(
            gameId,
            {
              scoreRaw: write.scoreRaw,
              periodKey,
              entrySource: write.entrySource ?? "paste",
              ...body,
              ...(write.inviteeIds?.length && {
                invitations: {
                  recipientIds: write.inviteeIds,
                  shareNote: true,
                  offsetMinutes: -new Date().getTimezoneOffset(),
                },
              }),
              ...(write.note !== undefined
                ? { note: write.note, noteSpoiler: write.noteSpoiler }
                : {}),
              expectedUpdatedAt: expected,
            },
            token,
          );
    if (!active()) return;
    prepare(gameId);
    writePostedScore(client, added ? { ...result, added } : result, viewer);
    if (write.moveFrom) {
      try {
        await clear(write.moveFrom);
      } catch {
        throw new PartialMoveError(`Saved to ${write.title}, but couldn't remove the original.`);
      }
    }
    // The game may be entirely new. Keep its provisional card in place
    // until we have the membership, without holding up the route change.
    if (!client.getQueryData<GamesResponse>(mine)?.games.some((g) => g.gameId === gameId)) {
      await client.invalidateQueries({ queryKey: mine });
    }
    return result;
  }

  return cache
    .build(client, {
      mutationKey: SCORE_WRITES,
      scope: { id: scoreScope(write) },
      networkMode: "always",
      retry: false,
      mutationFn: (_write: PendingScore) => save(),
      onSettled: () => {
        if (!active()) return;
        void client.invalidateQueries({ queryKey: ["games"] });
        void client.invalidateQueries({ queryKey: queryKeys.friends.all });
        if (write.kind !== "note") {
          void client.invalidateQueries({
            queryKey: ["game-score-check", write.gameId, periodKey],
          });
        }
      },
    })
    .execute(write);
}

export class PartialMoveError extends Error {}
