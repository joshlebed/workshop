// Nudge rules for the per-game board, kept pure so they are testable without
// a renderer. The server authors the state (`GameLeaderboardResponse.nudges`);
// this only turns it into what a row and the footer show.

import type {
  ChallengeCandidatesResponse,
  GameNudgeState,
  GamesResponse,
} from "@workshop/shared/games";

/**
 * Every friend on the board gets the hand once the viewer has played; what a
 * tap does depends on the status.
 * - `hidden`: no control (the viewer hasn't played, or it's a past day).
 * - `available`: tap to send.
 * - `sent`: already sent on this game today.
 * - `unreachable`: the friend has no device registered for notifications. A
 *   tap says so, so the viewer can tell them to turn notifications on.
 * - `spent`: today's allowance is used up. A tap says so.
 */
export type NudgeRowStatus = "hidden" | "available" | "sent" | "unreachable" | "spent";

export function nudgeRowStatus(
  state: GameNudgeState | null | undefined,
  userId: string,
): NudgeRowStatus {
  if (!state) return "hidden";
  if (state.nudgedUserIds.includes(userId)) return "sent";
  if (!state.reachableUserIds.includes(userId)) return "unreachable";
  if (state.remaining !== null && state.remaining <= 0) return "spent";
  return "available";
}

/**
 * The footer line under the board — the one place that says what the bare
 * hand on each row does. Null when there is nobody to poke.
 */
export function nudgeAllowanceLabel(
  state: GameNudgeState | null | undefined,
  friendCount: number,
): string | null {
  if (!state || friendCount === 0) return null;
  if (state.remaining !== null && state.remaining <= 0) return "No pokes left today";
  return `Poke a friend · ${state.remaining ?? "∞"} left today`;
}

/**
 * Why the viewer can't poke yet: sending needs notifications on this side
 * too. Keyed by what asking the device for them came back with.
 */
export function pokeBlockedMessage(
  readiness: "denied" | "dismissed" | "unsupported" | "outdated" | "sender_unreachable",
): string {
  // An installed app too old to have notifications: updating is the fix.
  if (readiness === "outdated") {
    return "Update HighScore from the App Store and enable notifications to send pokes";
  }
  if (readiness === "denied") {
    return "Turn on notifications for HighScore in Settings to poke friends";
  }
  if (readiness === "unsupported") {
    return "Download the HighScore iPhone app and enable notifications to send pokes";
  }
  return "Turn on notifications to poke friends";
}

/** The friend can't be poked until they turn notifications on. */
export function friendUnreachableMessage(name: string): string {
  return `${name} doesn't have push notifications. They need to enable notifications to receive pokes.`;
}

/** The toast for a send the server refused. */
export function nudgeRefusalMessage(reason: unknown, name: string, fallback: string): string {
  if (reason === "unreachable") return friendUnreachableMessage(name);
  if (reason === "sender_unreachable") return pokeBlockedMessage("sender_unreachable");
  return fallback;
}

/** The state after a successful nudge to `userId`, for the cached board. */
export function withNudgeSent(
  state: GameNudgeState,
  userId: string,
  server: Pick<GameNudgeState, "limit" | "remaining">,
): GameNudgeState {
  return {
    ...state,
    limit: server.limit,
    remaining: server.remaining,
    nudgedUserIds: state.nudgedUserIds.includes(userId)
      ? state.nudgedUserIds
      : [...state.nudgedUserIds, userId],
  };
}

// --- Pokes v2 (docs/highscore-pokes-v2.md) -----------------------------------
// The server decides whether a send is a poke or a challenge and never refuses
// a v2 sender over the friend's device, so a row is only ever available, sent
// or spent. Everything below is for `usePokesV2()` viewers only.

/** A v2 row hand: no `unreachable`, the friend needs nothing. */
export type PokeRowStatus = Exclude<NudgeRowStatus, "unreachable">;

/** The toast for a tap when today's allowance is used up. */
export const OUT_OF_POKES_MESSAGE = "You're out of pokes for today";

/**
 * A v2 row hand, on the home card or the board. `allowance` is present only
 * on a current day (home: `GamesResponse.nudges`; board: `nudges`, which also
 * needs the viewer to have posted), so no allowance means no hand.
 */
export function pokeRowStatus(
  allowance: { remaining: number | null } | null | undefined,
  nudgedUserIds: readonly string[] | null | undefined,
  userId: string,
): PokeRowStatus {
  if (!allowance) return "hidden";
  if (nudgedUserIds?.includes(userId)) return "sent";
  if (allowance.remaining !== null && allowance.remaining <= 0) return "spent";
  return "available";
}

/**
 * The home card's hands show only once the viewer has posted that game for
 * the day being viewed and that day is current (the server requires both).
 */
export function homePokeHandsShown(input: {
  v2: boolean;
  viewingToday: boolean;
  viewerPosted: boolean;
  allowance: unknown;
}): boolean {
  return input.v2 && input.viewingToday && input.viewerPosted && input.allowance != null;
}

/** The name a toast uses for a friend. */
export function friendName(displayName: string | null | undefined): string {
  return displayName?.trim() || "Your friend";
}

/**
 * After a send: what it was and whether a push went out. `pushed: false`
 * means it waits in their inbox. Absent fields are an older server: a poke,
 * pushed.
 */
export function nudgeSentMessage(
  name: string,
  result: { kind?: "poke" | "challenge" | undefined; pushed?: boolean | undefined },
): string {
  if (result.pushed === false) return `${name} will see it next time they open HighScore`;
  return result.kind === "challenge" ? `You challenged ${name}` : `You poked ${name}`;
}

/** The toast for a v2 send the server refused. Null = say nothing extra. */
export function nudgeRefusalMessageV2(reason: unknown, fallback: string): string {
  if (reason === "daily_limit") return OUT_OF_POKES_MESSAGE;
  if (reason === "not_played") return "Post your score first";
  if (reason === "already_nudged") return "Already sent today";
  return fallback;
}

/**
 * What the challenge link says when shared. With a readable score for the
 * day: the score to beat. Without one (or before posting): an invitation.
 */
export function challengeShareText(input: {
  gameTitle: string;
  url: string;
  /** The viewer's own already-formatted score for that day (`formatScoreValue`). */
  score: string | null;
}): string {
  if (input.score) {
    return `I got ${input.score} on today's ${input.gameTitle}. Beat me: ${input.url}`;
  }
  return `Play ${input.gameTitle} with me: ${input.url}`;
}

/** A challenge-menu row's hand: grey until tapped, a spinner, then lit for good. */
export type ChallengeRowState = "idle" | "sending" | "sent";

export function challengeRowState(
  candidate: { id: string; challenged: boolean },
  sending: ReadonlySet<string>,
): ChallengeRowState {
  if (candidate.challenged) return "sent";
  if (sending.has(candidate.id)) return "sending";
  return "idle";
}

/** Friends without the game show this many, then "Show all". */
export const CHALLENGE_MENU_COLLAPSED = 20;

/**
 * The challenge menu's one list, no headers: friends who have the game, then
 * friends who don't, each in the server's order. The second group shows
 * `CHALLENGE_MENU_COLLAPSED` until "Show all"; `hidden` is how many more.
 */
export function challengeMenuRows<T>(
  withGame: readonly T[],
  withoutGame: readonly T[],
  showAll: boolean,
): { rows: readonly T[]; hidden: number } {
  if (showAll || withoutGame.length <= CHALLENGE_MENU_COLLAPSED) {
    return { rows: [...withGame, ...withoutGame], hidden: 0 };
  }
  return {
    rows: [...withGame, ...withoutGame.slice(0, CHALLENGE_MENU_COLLAPSED)],
    hidden: withoutGame.length - CHALLENGE_MENU_COLLAPSED,
  };
}

/** The challenge menu's footer: how many are left today (pokes and challenges share it). */
export function challengeMenuFooter(
  allowance: { remaining: number | null } | null | undefined,
): string | null {
  if (!allowance) return null;
  if (allowance.remaining !== null && allowance.remaining <= 0) return "No pokes left today";
  return `Challenge a friend · ${allowance.remaining ?? "∞"} left today`;
}

/** The sheet a sender without push sees before their first poke or challenge. */
export function pushForPokesCopy(permission: "denied" | "undetermined"): {
  message: string;
  action: string;
} {
  return {
    message: "Pokes go both ways. Turn on notifications to send them.",
    action: permission === "denied" ? "Open Settings" : "Turn on",
  };
}

/** The home allowance after a send, from the server's numbers. */
export function withAllowanceSpent<T extends { remaining: number | null; limit: number | null }>(
  allowance: T,
  server: { limit: number | null; remaining: number | null },
): T {
  return { ...allowance, limit: server.limit, remaining: server.remaining };
}

/** `ids` with `userId` added once. */
export function withUserId(ids: readonly string[] | null | undefined, userId: string): string[] {
  const list = ids ?? [];
  return list.includes(userId) ? [...list] : [...list, userId];
}

type ServerAllowance = { limit: number | null; remaining: number | null };

/**
 * The cached `GET /v1/games` after a send on `gameId`: the friend's hand
 * lights and the day's allowance drops at once, before any refetch. Only a
 * list that carries v2 state (`nudges`) changes.
 */
export function applyNudgeSentToGames(
  list: GamesResponse | undefined,
  gameId: string,
  userId: string,
  server: ServerAllowance,
): GamesResponse | undefined {
  if (!list?.nudges) return list;
  return {
    ...list,
    nudges: withAllowanceSpent(list.nudges, server),
    games: list.games.map((g) =>
      g.gameId === gameId ? { ...g, nudgedUserIds: withUserId(g.nudgedUserIds, userId) } : g,
    ),
  };
}

/** The cached challenge menu after a send: the row stays "Sent". */
export function applyNudgeSentToCandidates(
  menu: ChallengeCandidatesResponse | undefined,
  userId: string,
  server: ServerAllowance,
): ChallengeCandidatesResponse | undefined {
  if (!menu) return menu;
  const mark = (rows: ChallengeCandidatesResponse["withGame"]) =>
    rows.map((r) => (r.id === userId ? { ...r, challenged: true } : r));
  return {
    ...menu,
    withGame: mark(menu.withGame),
    withoutGame: mark(menu.withoutGame),
    allowance: withAllowanceSpent(menu.allowance, server),
  };
}
