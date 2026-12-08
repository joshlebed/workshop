// Rules for the challenge-link landings (`/c/:token`) and for what old links
// (`/g/:token`, `/friends/accept/:token`) do after the pokes v2 switch.
// Pure (no React Native imports) so vitest can load it; the screens only draw
// what these return. Spec: docs/highscore-pokes-v2.md → "Challenge links".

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
 */
export type ChallengeLandingKind = "preview" | "game" | "landing";

export function challengeLandingKind(
  preview: Pick<ChallengePreviewLike, "viewer">,
  signedIn: boolean,
): ChallengeLandingKind {
  if (!signedIn || !preview.viewer) return "preview";
  if (preview.viewer.isSelf || preview.viewer.isFriend) return "game";
  return "landing";
}

/** The day the game detail opens on: the link's day while it is current, the viewer's today after. */
export function challengeDay(
  preview: Pick<ChallengePreviewLike, "periodKey" | "current">,
  today: string,
): string {
  return preview.current ? preview.periodKey : today;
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
 * The landing's friend action, decided before any tap.
 * - `sent`: a request is already out — no button, "Request sent".
 * - `add` with `instant`: the tap makes them friends at once.
 * - `add` without: the tap sends a request; the note says so first.
 */
export type ChallengeAddAction =
  | { kind: "sent"; label: string; note: string }
  | { kind: "add"; instant: boolean; label: string; note: string | null };

export function challengeAddAction(
  preview: Pick<ChallengePreviewLike, "challenger" | "instant" | "viewer">,
): ChallengeAddAction {
  const name = challengerName(preview);
  if (preview.viewer?.requestPending) {
    return {
      kind: "sent",
      label: "Request sent",
      note: `You'll see each other's scores once ${name} accepts.`,
    };
  }
  if (preview.instant) {
    return { kind: "add", instant: true, label: `Add ${name}`, note: null };
  }
  return {
    kind: "add",
    instant: false,
    label: "Send friend request",
    note: `This link no longer adds friends straight away. ${name} gets a friend request, and you'll see each other's scores once they accept.`,
  };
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
 * Old links (`/g/:token`, `/friends/accept/:token`) after the switch: the
 * sender's landing, and Add only sends a request. Flips on `POKES_V2_PUBLIC`
 * itself (passed in so both values are testable), never on the viewer: the
 * server flips the same rule for everyone at the same moment.
 */
export function oldLinksSendRequests(pokesV2Public: boolean): boolean {
  return pokesV2Public;
}

/**
 * What the screen shows after Add on an old link.
 * - `picker`: before the switch, a formed friendship goes on to today's
 *   post-accept steps (friends, then games), exactly as before.
 * - `requested`: a request was sent; nothing claims a friendship.
 * - `friends`: after the switch the request met one of theirs, so the
 *   friendship did form; say so, with no further steps.
 * - `legacy-pending`: before the switch, a pending answer (the token stopped
 *   vouching) keeps today's "Request sent — …" message.
 */
export type OldLinkAddOutcome = "picker" | "requested" | "friends" | "legacy-pending";

export function oldLinkAddOutcome(
  pokesV2Public: boolean,
  result: { status: "accepted" | "pending"; hasFriend: boolean },
): OldLinkAddOutcome {
  const formed = result.status === "accepted" && result.hasFriend;
  if (!oldLinksSendRequests(pokesV2Public)) return formed ? "picker" : "legacy-pending";
  return formed ? "friends" : "requested";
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

/** The old-link request landing's copy (after the switch), before and after the tap. */
export function oldLinkCopy(displayName: string | null) {
  const name = displayName?.trim();
  return {
    note: `Adding sends ${name ?? "them"} a friend request. You'll see each other's scores once they accept.`,
    requested: {
      title: "Request sent",
      body: `You'll see each other's scores once ${name ?? "they"} ${name ? "accepts" : "accept"}.`,
    },
    friends: {
      title: name ? `You're friends with ${name}` : "You're friends now",
      body: "You'll see each other's daily scores on the games you both play.",
    },
  };
}
