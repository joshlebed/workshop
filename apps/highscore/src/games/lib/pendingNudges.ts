// Optimistic pokes and challenges, with one rule: **the query cache holds only
// what the server said.** A send is a react-query mutation, and the mutations
// still in flight are the optimistic state. A screen shows
//
//     what the server said  +  the sends still out      (`withPendingNudgesOn*`)
//
// so there is nothing to roll back. A send that fails stops being pending and
// its mark is gone; one that succeeds writes the server's answer into the
// cache before it stops being pending, so the mark never flickers. A refetch
// that lands mid-send cannot unlight a hand, and two sends at once cannot undo
// each other, because neither ever wrote a guess anywhere.
//
// To add a surface that shows sent hands or the allowance: read its query
// through the matching overlay (`select`), and write the answer in
// `writeNudgeSent`. Never `setQueryData` a guess.
//
// No React here, so a test drives it with a real QueryClient.

import type { MutationOptions, QueryClient } from "@tanstack/react-query";
import { ApiError } from "@workshop/api-client/apiError";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type {
  ChallengeCandidatesResponse,
  GameLeaderboardResponse,
  GameNudgeState,
  GamesResponse,
  SendGameNudgeResponse,
} from "@workshop/shared/games";
import {
  applyNudgeSentToCandidates,
  applyNudgeSentToGames,
  withNudgeSent,
  withUserId,
} from "./nudges";
import { challengeCandidatesKey } from "./pokesQueries";

type NudgeKind = "poke" | "challenge";
type Allowance = { limit: number | null; remaining: number | null };

/** One send: the mutation's variables, and so what a pending send is. */
export interface NudgeSend {
  gameId: string;
  periodKey: string;
  userId: string;
  /** The client's guess (`guessNudgeKind`) until the server answers. */
  kind: NudgeKind;
}

const NUDGE_MUTATION_KEY = ["games", "nudge"] as const;

/** Filter for the sends still out, for `useMutationState` and the cache. */
export const PENDING_NUDGES_FILTER = {
  mutationKey: NUDGE_MUTATION_KEY,
  status: "pending",
} as const;

/** Why the server refused a send (`details.reason`), if it said. */
export function nudgeRefusalReason(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  const reason = (error.details as { reason?: unknown } | undefined)?.reason;
  return typeof reason === "string" ? reason : null;
}

/**
 * The send mutation. Its callbacks are the only place a send touches the
 * query cache, and they run before the send stops being pending.
 */
export function nudgeMutationOptions(
  queryClient: QueryClient,
  request: (send: NudgeSend) => Promise<SendGameNudgeResponse>,
): MutationOptions<SendGameNudgeResponse, unknown, NudgeSend> {
  return {
    mutationKey: NUDGE_MUTATION_KEY,
    mutationFn: request,
    // Offline, fail now. The default pauses the mutation until the network
    // is back: the hand would stay lit for a poke that may never go out.
    networkMode: "always",
    onSuccess: (res, send) =>
      writeNudgeSent(queryClient, { ...send, kind: res.kind ?? "poke" }, res.nudges),
    onError: (error, send) => {
      // Sent earlier (another device): the mark is true, the numbers unknown.
      if (nudgeRefusalReason(error) === "already_nudged") writeNudgeSent(queryClient, send, null);
    },
  };
}

/**
 * Writes a send the server has confirmed into every cache that shows it.
 * `allowance` null = keep each cache's own numbers.
 */
function writeNudgeSent(queryClient: QueryClient, send: NudgeSend, allowance: Allowance | null) {
  const { gameId, periodKey, userId, kind } = send;
  queryClient.setQueryData<GamesResponse>(queryKeys.games.mine(periodKey), (list) =>
    list?.nudges
      ? applyNudgeSentToGames(list, gameId, userId, allowance ?? list.nudges, kind)
      : list,
  );
  queryClient.setQueryData<GameLeaderboardResponse>(
    queryKeys.games.leaderboard(gameId, periodKey),
    (board) =>
      board?.nudges
        ? {
            ...board,
            nudges: withNudgeSent(board.nudges, userId, allowance ?? board.nudges, kind),
          }
        : board,
  );
  queryClient.setQueryData<ChallengeCandidatesResponse>(
    challengeCandidatesKey(gameId, periodKey),
    (menu) => (menu ? applyNudgeSentToCandidates(menu, userId, allowance ?? menu.allowance) : menu),
  );
}

/** The sends still out, read from the mutation cache. */
export function pendingNudgeSends(queryClient: QueryClient): NudgeSend[] {
  return queryClient
    .getMutationCache()
    .findAll(PENDING_NUDGES_FILTER)
    .flatMap((m) => (m.state.variables ? [m.state.variables as NudgeSend] : []));
}

// --- Overlays -----------------------------------------------------------------
// Each takes what the server said and the sends still out, and returns what to
// show. A pending send lights its friend's hand and takes one from the
// allowance, unless the data already shows that send (a refetch that landed
// after the server stored it, before its answer arrived): then it adds
// nothing, so it is never counted twice.

function withSpent<T extends { remaining: number | null }>(allowance: T, count: number): T {
  if (allowance.remaining === null || count === 0) return allowance;
  return { ...allowance, remaining: Math.max(0, allowance.remaining - count) };
}

/** The pending sends this data does not show yet, split by whether it could. */
function unseen(
  pending: readonly NudgeSend[],
  isHere: (send: NudgeSend) => boolean,
  alreadySent: (send: NudgeSend) => boolean,
): { here: NudgeSend[]; count: number } {
  const here: NudgeSend[] = [];
  let count = 0;
  for (const send of pending) {
    const visible = isHere(send);
    if (visible && alreadySent(send)) continue;
    count += 1;
    if (visible) here.push(send);
  }
  return { here, count };
}

function withMarks<T extends { nudgedUserIds?: string[]; challengedUserIds?: string[] }>(
  target: T,
  sends: readonly NudgeSend[],
): T {
  let next = target;
  for (const { userId, kind } of sends) {
    next = {
      ...next,
      nudgedUserIds: withUserId(next.nudgedUserIds, userId),
      ...(kind === "challenge"
        ? { challengedUserIds: withUserId(next.challengedUserIds, userId) }
        : {}),
    };
  }
  return next;
}

/** `GET /v1/games` as the home shows it while sends are out. */
export function withPendingNudgesOnGames(
  list: GamesResponse,
  pending: readonly NudgeSend[],
): GamesResponse {
  if (!list.nudges || pending.length === 0) return list;
  const game = (send: NudgeSend) =>
    send.periodKey === list.periodKey ? list.games.find((g) => g.gameId === send.gameId) : null;
  const { here, count } = unseen(
    pending,
    (send) => !!game(send),
    (send) => !!game(send)?.nudgedUserIds?.includes(send.userId),
  );
  return {
    ...list,
    nudges: withSpent(list.nudges, count),
    games: list.games.map((g) =>
      withMarks(
        g,
        here.filter((send) => send.gameId === g.gameId),
      ),
    ),
  };
}

/** A game's board as it shows while sends are out. */
export function withPendingNudgesOnBoard(
  board: GameLeaderboardResponse,
  pending: readonly NudgeSend[],
): GameLeaderboardResponse {
  const state = board.nudges;
  if (!state || pending.length === 0) return board;
  const { here, count } = unseen(
    pending,
    (send) => send.gameId === board.gameId && send.periodKey === board.periodKey,
    (send) => state.nudgedUserIds.includes(send.userId),
  );
  const marked: GameNudgeState = withMarks(state, here);
  return { ...board, nudges: withSpent(marked, count) };
}

/** The challenge menu as it shows while sends are out. */
export function withPendingNudgesOnMenu(
  menu: ChallengeCandidatesResponse,
  pending: readonly NudgeSend[],
): ChallengeCandidatesResponse {
  if (pending.length === 0) return menu;
  const rows = [...menu.withGame, ...menu.withoutGame];
  const { here, count } = unseen(
    pending,
    (send) => send.gameId === menu.gameId && send.periodKey === menu.periodKey,
    (send) => rows.some((r) => r.id === send.userId && r.challenged),
  );
  const sentTo = new Set(here.map((send) => send.userId));
  const mark = (list: ChallengeCandidatesResponse["withGame"]) =>
    list.map((r) => (sentTo.has(r.id) ? { ...r, challenged: true } : r));
  return {
    ...menu,
    withGame: mark(menu.withGame),
    withoutGame: mark(menu.withoutGame),
    allowance: withSpent(menu.allowance, count),
  };
}
