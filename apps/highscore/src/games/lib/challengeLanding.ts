// Rules for the challenge-link landings (`/c/:token`) and for what old links
// (`/g/:token`, `/friends/accept/:token`) do after the pokes v2 switch.
// Pure (no React Native imports) so vitest can load it; the screens only draw
// what these return. Spec: docs/highscore-pokes-v2.md → "Challenge links".

import { isChallengeDayCurrent } from "@workshop/shared/challengeLinks";

/** The parts of `ChallengeLinkPreview` the landings read. */
export interface ChallengePreviewLike {
  token: string;
  challenger: { userId: string; displayName: string | null };
  game: { id: string; title: string };
  periodKey: string;
  current: boolean;
  score: { display: string } | null;
  instant: boolean;
  viewer?: { isSelf: boolean; isFriend: boolean; requestPending: boolean };
}

/**
 * Which landing a resolved link shows.
 * - `preview`: no account (signed out) — the public preview, then sign-in.
 * - `game`: a friend or the challenger — straight to the game detail.
 * - `landing`: an account that is not a friend — Add / View profile / Go to.
 * - `no-viewer`: signed in, but the resolve came back without the viewer's
 *   part (a read that went out without a working session). Never the signed-out
 *   preview: the screen reads again once, then offers Try again.
 */
export type ChallengeLandingKind = "preview" | "game" | "landing" | "no-viewer";

export function challengeLandingKind(
  preview: Pick<ChallengePreviewLike, "viewer">,
  signedIn: boolean,
): ChallengeLandingKind {
  if (!signedIn) return "preview";
  if (!preview.viewer) return "no-viewer";
  if (preview.viewer.isSelf || preview.viewer.isFriend) return "game";
  return "landing";
}

/** A landing for a signed-in viewer that has been decided: it holds until the screen leaves. */
export interface DecidedChallengeLanding<P> {
  kind: "game" | "landing";
  preview: P;
}

/**
 * What the landing shows now. Once a signed-in landing is decided it is
 * frozen: a later read (a tab-focus refetch after Add, which now says
 * `isFriend`) never swaps the stranger landing or its friends step for the
 * friend redirect. Signed out nothing is frozen, so signing in re-decides.
 */
export function currentChallengeLanding<P extends Pick<ChallengePreviewLike, "viewer">>(
  decided: DecidedChallengeLanding<P> | null,
  preview: P | undefined,
  signedIn: boolean,
): { kind: ChallengeLandingKind; preview: P } | null {
  if (signedIn && decided) return decided;
  if (!preview) return null;
  return { kind: challengeLandingKind(preview, signedIn), preview };
}

/** The landing to freeze, once a read decides one (`game` or `landing`, never a preview). */
export function decidedChallengeLanding<P>(
  landing: { kind: ChallengeLandingKind; preview: P } | null,
): DecidedChallengeLanding<P> | null {
  if (!landing || (landing.kind !== "game" && landing.kind !== "landing")) return null;
  return { kind: landing.kind, preview: landing.preview };
}

/**
 * The stashed link is used up once a signed-in landing is decided (the viewer
 * is known) or the link is dead. Not on the public preview, and not on a read
 * without the viewer: sign-in or Try again still needs to come back here.
 */
export function challengeStashSpent(kind: ChallengeLandingKind | null, dead: boolean): boolean {
  return dead || kind === "game" || kind === "landing";
}

/**
 * Whether the link's day is still the day to play, for this viewer: the
 * server's `current` and the shared rule (`isChallengeDayCurrent`: the link's
 * day is the viewer's own today). Both, so an answer from an older server
 * (UTC today ±1) can't open a day the viewer is not on.
 */
export function challengeIsCurrent(
  preview: Pick<ChallengePreviewLike, "periodKey" | "current">,
  today: string,
): boolean {
  return preview.current && isChallengeDayCurrent(preview.periodKey, today);
}

/**
 * The preview as this viewer should see it: `current` by `challengeIsCurrent`,
 * and no score once the day is not theirs (the score is for another puzzle).
 */
export function challengeForToday<
  P extends Pick<ChallengePreviewLike, "periodKey" | "current" | "score">,
>(preview: P, today: string): P {
  if (challengeIsCurrent(preview, today)) return preview;
  return { ...preview, current: false, score: null };
}

/** The day the game detail opens on: the link's day while it is current, the viewer's today after. */
export function challengeDay(
  preview: Pick<ChallengePreviewLike, "periodKey" | "current">,
  today: string,
): string {
  return challengeIsCurrent(preview, today) ? preview.periodKey : today;
}

/**
 * `/games/<id>?date=<day>&challenge=<token>` — slice 06 reads `challenge` for the
 * banner and the pinned score. The challenger opening their own link gets no
 * `challenge` (there is nobody to beat).
 */
export function challengeGamePath(
  preview: Pick<ChallengePreviewLike, "token" | "game" | "periodKey" | "current" | "viewer">,
  today: string,
): string {
  const params = new URLSearchParams({ date: challengeDay(preview, today) });
  if (!preview.viewer?.isSelf) params.set("challenge", preview.token);
  return `/games/${encodeURIComponent(preview.game.id)}?${params.toString()}`;
}

/** A name for the challenger, wherever one is shown. */
export function challengerName(preview: Pick<ChallengePreviewLike, "challenger">): string {
  return preview.challenger.displayName?.trim() || "Someone";
}

/**
 * The headline and the line under it. With a score: "{name} challenged you to
 * {game}" over "{score} to beat". Without one (a day that is over, a loss, an
 * unread result): "{name} wants you to play {game}".
 */
export function challengeHeadline(
  preview: Pick<ChallengePreviewLike, "challenger" | "game" | "score">,
): { title: string; scoreLine: string | null } {
  const name = challengerName(preview);
  if (preview.score) {
    return {
      title: `${name} challenged you to ${preview.game.title}`,
      scoreLine: `${preview.score.display} to beat`,
    };
  }
  return { title: `${name} wants you to play ${preview.game.title}`, scoreLine: null };
}

/**
 * The landing's friend action, decided before any tap. No explanatory line:
 * the button's words say it (operator review).
 * - `sent`: a request is already out — no button, "Request sent" and nothing under it.
 * - `add` with `instant`: the tap makes them friends at once ("Add {name}").
 * - `add` without: the tap sends a request ("Send friend request").
 */
export type ChallengeAddAction =
  | { kind: "sent"; label: string }
  | { kind: "add"; instant: boolean; label: string };

export function challengeAddAction(
  preview: Pick<ChallengePreviewLike, "challenger" | "instant" | "viewer">,
): ChallengeAddAction {
  const name = challengerName(preview);
  if (preview.viewer?.requestPending) {
    return { kind: "sent", label: "Request sent" };
  }
  if (preview.instant) {
    return { kind: "add", instant: true, label: `Add ${name}` };
  }
  return { kind: "add", instant: false, label: "Send friend request" };
}

/** What Add on a challenge landing did, from `POST /v1/challenge-links/:token/join`. */
export function challengeJoinOutcome(status: "accepted" | "pending"): "friends" | "requested" {
  return status === "accepted" ? "friends" : "requested";
}

/** The line under the challenger's name: games they play and friends in common. */
export function profileSummaryLine(profile: {
  games: readonly unknown[] | null;
  mutualFriends: readonly { displayName: string | null }[];
}): string | null {
  const parts: string[] = [];
  const games = profile.games?.length ?? 0;
  if (games > 0) parts.push(`Plays ${games} ${games === 1 ? "game" : "games"}`);
  const names = profile.mutualFriends.map((f) => f.displayName?.trim() || "someone you know");
  const [first, second] = names;
  if (first && !second) parts.push(`Friends with ${first}`);
  else if (first && second && names.length === 2) parts.push(`Friends with ${first} and ${second}`);
  else if (first && names.length > 2) {
    const others = names.length - 1;
    parts.push(`Friends with ${first} and ${others} ${others === 1 ? "other" : "others"} you know`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * Old links (`/g/:token`, `/friends/accept/:token`) after the switch: no
 * landing of their own, they open the sender's profile, whose Add sends a
 * request. Flips on `POKES_V2_PUBLIC` itself (passed in so both values are
 * testable), never on the viewer: the server flips the same rule for
 * everyone at the same moment.
 */
export function oldLinksSendRequests(pokesV2Public: boolean): boolean {
  return pokesV2Public;
}

/**
 * Where an old link goes once its sender is resolved (signed in).
 * - `flow`: before the switch, exactly today's flow, step for step.
 * - `profile`: after it, the sender's profile (`?via=` the token, which
 *   vouches a stranger in), friend or not.
 * - `own`: your own link, after it: what today's flow does with one (home
 *   for a play link, the "your invite link" card for an invite).
 */
export type OldLinkDestination = "flow" | "profile" | "own";

export function oldLinkDestination(
  pokesV2Public: boolean,
  viewer: { isSelf: boolean },
): OldLinkDestination {
  if (!oldLinksSendRequests(pokesV2Public)) return "flow";
  return viewer.isSelf ? "own" : "profile";
}

/**
 * The line under a person on the friends step: which of the viewer's *other*
 * friends they also know. Null when the new friend is the only link, since the
 * page already says whose friends these are. (Same rule as PR #648's
 * `alsoFriendsWithLine`.)
 */
export function alsoFriendsWithLine(
  person: { mutualFriends: readonly { userId: string; displayName: string | null }[] },
  friendId: string,
): string | null {
  const names = person.mutualFriends
    .filter((f) => f.userId !== friendId)
    .map((f) => f.displayName?.trim() || "someone you know");
  const [first, second] = names;
  if (!first) return null;
  if (!second) return `Also friends with ${first}`;
  if (names.length === 2) return `Also friends with ${first} and ${second}`;
  return `Also friends with ${first}, ${second} and ${names.length - 2} more`;
}

/**
 * The friends step after a link made a friendship: "You're friends with
 * {name}" over this line, then the friend's friends, each with Request.
 */
export function friendsStepCopy(displayName: string | null): { title: string; line: string } {
  const name = displayName?.trim() || "your friend";
  return { title: `You're friends with ${name}`, line: "Some more people you might know" };
}

/** The sign-in screen's context line while a challenge link is stashed. */
export function signInContextLine(
  preview: Pick<ChallengePreviewLike, "challenger" | "game">,
): string {
  return `${challengerName(preview)} challenged you to ${preview.game.title}`;
}

/**
 * The friends step's state. It may only be skipped ("nobody to list") on a
 * read made after the friendship formed: the mutuals cache can hold a list
 * from before it (empty, or missing this friend's circle), and skipping on that
 * drops the step for everyone. `since` is when the step appeared (after the
 * join answered); until a read or an error lands after it, the step waits.
 */
export type FriendsStepState = "loading" | "skip" | "show";

export function friendsStepState(input: {
  /** The friend's friends from the mutuals read (`mutualsVia`), null before any read. */
  people: readonly unknown[] | null;
  dataUpdatedAt: number;
  isError: boolean;
  errorUpdatedAt: number;
  since: number;
}): FriendsStepState {
  const { people, dataUpdatedAt, isError, errorUpdatedAt, since } = input;
  if (people && dataUpdatedAt >= since) return people.length > 0 ? "show" : "skip";
  if (isError && errorUpdatedAt >= since) return "skip";
  return "loading";
}
