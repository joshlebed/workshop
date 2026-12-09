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
  readiness:
    | "denied"
    | "dismissed"
    | "unsupported"
    | "outdated"
    | "sender_unreachable"
    | "failed"
    | "impersonating",
): string {
  // A build with push that could not get a token: not an update problem.
  if (readiness === "failed") return POKE_SEND_FAILED_MESSAGE;
  if (readiness === "impersonating") return IMPERSONATING_POKE_MESSAGE;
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

/** The generic send failure (also a push token that could not be made). */
export const POKE_SEND_FAILED_MESSAGE = "Couldn't send that";

/** A poke or challenge tapped while an admin views someone else's account. */
export const IMPERSONATING_POKE_MESSAGE = "Stop impersonating before poking.";

/**
 * Why push registration did not end in `ready`, as the toast's key. Only a
 * build without push (`pushSupported` false) is told to update; a build with
 * push that could not read the permission or mint a token gets the generic
 * error; web is told to get the app.
 */
export function pokePushBlockReason(
  readiness: "denied" | "dismissed" | "unsupported" | "failed" | "impersonating",
  env: { os: string; pushSupported: boolean },
): "denied" | "dismissed" | "unsupported" | "outdated" | "failed" | "impersonating" {
  if (readiness !== "unsupported") return readiness;
  if (env.os === "web") return "unsupported";
  return env.pushSupported ? "failed" : "outdated";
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
  /** What the server said the send was (v2); a challenge is remembered as one. */
  kind?: "poke" | "challenge",
): GameNudgeState {
  return {
    ...state,
    limit: server.limit,
    remaining: server.remaining,
    nudgedUserIds: state.nudgedUserIds.includes(userId)
      ? state.nudgedUserIds
      : [...state.nudgedUserIds, userId],
    ...(kind === "challenge"
      ? { challengedUserIds: withUserId(state.challengedUserIds, userId) }
      : {}),
  };
}

// --- Pokes v2 (docs/highscore-pokes-v2.md) -----------------------------------
// The server decides whether a send is a poke or a challenge and never refuses
// a v2 sender over the friend's device, so a row is only ever available, sent
// or spent. Everything below is for `usePokesV2()` viewers only.

/** A v2 row hand: no `unreachable`, the friend needs nothing. */
export type PokeRowStatus = Exclude<NudgeRowStatus, "unreachable">;

/**
 * Today's allowance is used up: the toast and the menu footer say this one
 * phrase (operator review).
 */
export const OUT_OF_POKES_MESSAGE = "You're out of pokes for today";

/** How long the out-of-pokes toast shows; a tap inside it adds no second one. */
export const OUT_OF_POKES_TOAST_MS = 3500;

/** Whether a tap with nothing left should toast again (never two identical at once). */
export function outOfPokesToastDue(lastShownAt: number | null, now: number): boolean {
  return lastShownAt === null || now - lastShownAt >= OUT_OF_POKES_TOAST_MS;
}

/**
 * A hand's label for assistive tech: "Poke {name}" while it can be sent, and
 * once lit, what was sent: "Challenged {name}" or "Poked {name}".
 */
export function pokeHandLabel(name: string, status: PokeRowStatus, challenged: boolean): string {
  if (status === "sent") return challenged ? `Challenged ${name}` : `Poked ${name}`;
  return `Poke ${name}`;
}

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
 * After a send: what it was, never whether a push went out (a sender does not
 * learn whether the friend has notifications). No `kind` = an older server: a
 * poke.
 */
export function nudgeSentMessage(
  name: string,
  result: { kind?: "poke" | "challenge" | undefined },
): string {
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
 * The viewer's score as the challenge link's share text prints it: the text
 * their row shows (the game's formatter output, `summarizeGameScoreBody`),
 * or the bare formatted value when the row has no text. Null = no score.
 */
export function challengeShareScore(
  rowText: string | null,
  formattedValue: string | null,
): string | null {
  return rowText?.trim() || formattedValue;
}

/**
 * What the challenge link says when shared. With a score for the day: the
 * dare, a blank line, the score as the player's row shows it (often several
 * lines), then the link (operator's wording). Without one: an invitation and
 * the link. The card and link title under it never repeat the first line
 * (functions/_lib/og.ts).
 */
export function challengeShareText(input: {
  gameTitle: string;
  url: string;
  /** The viewer's own score for that day (`challengeShareScore`). */
  score: string | null;
}): string {
  if (input.score) {
    return `See if you can beat my ${input.gameTitle} score:\n\n${input.score}\n${input.url}`;
  }
  return `Play ${input.gameTitle} with me: ${input.url}`;
}

/**
 * A challenge-menu row's hand: grey until tapped, a spinner, then lit for
 * good; dimmed ("spent") while today's allowance is used up (a tap still
 * toasts).
 */
export type ChallengeRowState = "idle" | "sending" | "sent" | "spent";

export function challengeRowState(
  candidate: { id: string; challenged: boolean },
  sending: ReadonlySet<string>,
  allowance?: { remaining: number | null } | null,
): ChallengeRowState {
  if (candidate.challenged) return "sent";
  if (sending.has(candidate.id)) return "sending";
  if (allowance && allowance.remaining !== null && allowance.remaining <= 0) return "spent";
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

/**
 * The challenge menu's search field shows only once the list is longer than
 * this: a short list is read at a glance, and a field there is in the way.
 */
export const CHALLENGE_MENU_SEARCH_MIN = 8;

export function challengeMenuSearchShown(candidateCount: number): boolean {
  return candidateCount > CHALLENGE_MENU_SEARCH_MIN;
}

/** Case, accents and repeated spaces don't count ("José" is found by "jose"). */
function searchFold(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * The challenge menu's rows while a search is typed: every friend whose name
 * contains it (both groups, in the menu's order, never cut at 20). `null` for
 * a blank query, so the menu shows its usual list (`challengeMenuRows`).
 */
export function challengeMenuSearchRows<T extends { displayName: string | null }>(
  withGame: readonly T[],
  withoutGame: readonly T[],
  query: string,
): readonly T[] | null {
  const q = searchFold(query);
  if (!q) return null;
  return [...withGame, ...withoutGame].filter((c) => searchFold(c.displayName ?? "").includes(q));
}

/** The line in place of the list when a search finds nobody. */
export function challengeMenuNoMatch(query: string): string {
  return `No friends match “${query.trim()}”`;
}

/** The v2 board's footer: as v1, but a spent day says the one out-of-pokes phrase. */
export function pokeAllowanceLabelV2(
  state: { remaining: number | null } | null | undefined,
  friendCount: number,
): string | null {
  if (!state || friendCount === 0) return null;
  if (state.remaining !== null && state.remaining <= 0) return OUT_OF_POKES_MESSAGE;
  return `Poke a friend · ${state.remaining ?? "∞"} left today`;
}

/**
 * The line under the challenge menu's title: the game, then how many sends
 * are left today (pokes and challenges share the allowance). No count for an
 * unlimited sender or before the allowance has loaded; a spent day says the
 * one out-of-pokes phrase instead.
 */
export function challengeMenuSubtitle(
  gameTitle: string,
  allowance: { remaining: number | null } | null | undefined,
): string {
  if (!allowance || allowance.remaining === null) return gameTitle;
  if (allowance.remaining <= 0) return OUT_OF_POKES_MESSAGE;
  return `${gameTitle} · ${allowance.remaining} left today`;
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
  kind?: "poke" | "challenge",
): GamesResponse | undefined {
  if (!list?.nudges) return list;
  return {
    ...list,
    nudges: withAllowanceSpent(list.nudges, server),
    games: list.games.map((g) =>
      g.gameId === gameId
        ? {
            ...g,
            nudgedUserIds: withUserId(g.nudgedUserIds, userId),
            ...(kind === "challenge"
              ? { challengedUserIds: withUserId(g.challengedUserIds, userId) }
              : {}),
          }
        : g,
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

/**
 * What a send will be, before the server says: the challenge menu lists
 * friends who have not posted (a challenge), a row hand sits on a friend who
 * has (a poke). The answer's `kind` is the truth.
 */
export function guessNudgeKind(fromMenu: boolean): "poke" | "challenge" {
  return fromMenu ? "challenge" : "poke";
}

/**
 * A synchronous once-at-a-time guard for sends, keyed by game and friend. A
 * fast double tap lands twice before any state re-renders the hand as
 * pending, so the check has to be a plain read-and-set, not React state.
 */
export interface SendGuard {
  /** Runs `task` unless one for `key` is still running; returns whether it ran. */
  run: (key: string, task: () => Promise<void>) => boolean;
  busy: (key: string) => boolean;
}

export function createSendGuard(): SendGuard {
  const running = new Set<string>();
  return {
    run(key, task) {
      if (running.has(key)) return false;
      running.add(key);
      let p: Promise<void>;
      try {
        p = task();
      } catch {
        running.delete(key);
        return true;
      }
      void p.then(
        () => running.delete(key),
        () => running.delete(key),
      );
      return true;
    },
    busy: (key) => running.has(key),
  };
}

/**
 * The days whose cached `GET /v1/games` a send leaves stale. The send's own
 * day is written from the answer at once; the home reads today's allowance
 * (`nudges`) from today's list, so a send from a board on another day
 * refreshes that one too.
 */
export function gamesDaysStaleAfterSend(periodKey: string, today: string): string[] {
  return periodKey === today ? [] : [today];
}
