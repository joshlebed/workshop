// Pure rules for the inbox screen and the home header badges
// (apps/highscore/CLAUDE.md → "Home header, inbox"), and the team's messages in it. The server decides what is in the
// inbox and what is unread; this only words it. One list, newest first, no
// sections and no per-row read state.

import { isChallengeDayCurrent } from "@workshop/shared/challengeLinks";
import { DIRECT_THREAD_ID } from "@workshop/shared/feedback";
import type { InboxItem, InboxNudgeItem, PokesPerson } from "@workshop/shared/games";
import { teamAuthorName } from "../../feedback/threads";

/** One run of a row's sentence; `strong` runs (the name, the game) are set brighter. */
export interface InboxCopyRun {
  text: string;
  strong?: boolean;
}

/** A person's name as the inbox says it. Names fall back to "A friend" (spec, push copy). */
function inboxName(person: Pick<PokesPerson, "displayName">): string {
  return person.displayName?.trim() || "A friend";
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

const isPerson = (v: unknown): boolean =>
  isRecord(v) &&
  typeof v.id === "string" &&
  (v.displayName === null || typeof v.displayName === "string");

const isGame = (v: unknown): boolean =>
  isRecord(v) && typeof v.id === "string" && typeof v.title === "string";

/**
 * The rows this client knows how to draw. A newer server can add a kind (or
 * send a row it cannot shape); such a row is left out rather than crashing
 * the list, and the rest show as usual.
 */
export function knownInboxItems(items: readonly unknown[] | null | undefined): InboxItem[] {
  if (!Array.isArray(items)) return [];
  return items.filter((item): item is InboxItem => {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.at !== "string") return false;
    if (!isPerson(item.user)) return false;
    switch (item.kind) {
      case "friend_accepted":
        return true;
      case "poke":
      case "challenge":
      case "link_joined":
        return isGame(item.game) && typeof item.periodKey === "string";
      case "score_reply":
        return (
          isGame(item.game) &&
          typeof item.periodKey === "string" &&
          typeof item.ownerId === "string"
        );
      case "team_message":
        return (
          typeof item.text === "string" &&
          (item.feedbackId === null || typeof item.feedbackId === "string")
        );
      default:
        return false;
    }
  });
}

/** The row's sentence, as runs so the screen can emphasise the name and the game. */
export function inboxCopy(item: InboxItem): InboxCopyRun[] {
  const name: InboxCopyRun = { text: inboxName(item.user), strong: true };
  switch (item.kind) {
    case "poke":
      return [name, { text: " poked you in " }, { text: item.game.title, strong: true }];
    case "challenge":
      return [name, { text: " challenged you to " }, { text: item.game.title, strong: true }];
    case "friend_accepted":
      return [name, { text: " accepted your friend request" }];
    case "link_joined":
      return [
        name,
        { text: " joined through your " },
        { text: item.game.title, strong: true },
        { text: " challenge" },
      ];
    case "score_reply":
      return [
        name,
        { text: " replied in a " },
        { text: item.game.title, strong: true },
        { text: " thread you joined" },
      ];
    case "team_message":
      return [
        // The admin who wrote it ("Josh (HighScore dev)"), else the team.
        { text: teamAuthorName(item.adminName), strong: true },
        { text: item.feedbackId ? " replied to your feedback: " : ": " },
        { text: item.text },
      ];
  }
}

/** The sentence as plain text (accessibility labels, tests). */
export function inboxCopyText(item: InboxItem): string {
  return inboxCopy(item)
    .map((run) => run.text)
    .join("");
}

/**
 * The small icon at a row's right, before the caret: what kind of thing it is
 * (pixelarticons names). The headline says the rest; there is no label.
 */
export function inboxKindIcon(
  kind: InboxItem["kind"],
): "poke" | "zap" | "user" | "link" | "message" {
  switch (kind) {
    case "poke":
      return "poke";
    case "challenge":
      return "zap";
    case "friend_accepted":
      return "user";
    case "link_joined":
      return "link";
    case "score_reply":
    case "team_message":
      return "message";
  }
}

/** The row's label for assistive tech: the headline and how long ago. */
export function inboxRowLabel(item: InboxItem, ago: string): string {
  return `${inboxCopyText(item)}, ${ago}`;
}

function isNudgeItem(item: InboxItem): item is InboxNudgeItem {
  return item.kind === "poke" || item.kind === "challenge";
}

/**
 * Where a tap on the row goes: a poke opens that game's day; a challenge opens
 * its day while that is the viewer's `today` (`isChallengeDayCurrent`, the
 * landing's and the game detail's rule), else today; a team message, its
 * thread on the feedback page. Score replies open the original score's thread.
 * The remaining rows open the person's profile.
 */
export type InboxRowTarget =
  | { kind: "game"; gameId: string; periodKey: string; ownerId?: string }
  | { kind: "thread"; threadId: string }
  | { kind: "profile"; userId: string };

export function inboxRowTarget(item: InboxItem, today: string): InboxRowTarget {
  if (item.kind === "team_message") {
    return { kind: "thread", threadId: item.feedbackId ?? DIRECT_THREAD_ID };
  }
  if (item.kind === "score_reply") {
    return { kind: "game", gameId: item.game.id, periodKey: item.periodKey, ownerId: item.ownerId };
  }
  if (isNudgeItem(item)) {
    const periodKey =
      item.kind === "challenge" && !isChallengeDayCurrent(item.periodKey, today)
        ? today
        : item.periodKey;
    return { kind: "game", gameId: item.game.id, periodKey };
  }
  return { kind: "profile", userId: item.user.id };
}

/** A header badge's text: nothing at zero, the count up to 9, then "9+". */
export function badgeLabel(count: number | null | undefined): string | null {
  if (count == null || !Number.isFinite(count) || count <= 0) return null;
  return count > 9 ? "9+" : String(Math.floor(count));
}

/** The inbox button's accessibility label. */
export function inboxButtonLabel(unread: number | null | undefined): string {
  const n = unread != null && unread > 0 ? Math.floor(unread) : 0;
  if (n === 0) return "Inbox";
  return n === 1 ? "Inbox, 1 new" : `Inbox, ${n} new`;
}

/** The avatar button's accessibility label: it carries the pending friend requests. */
export function profileButtonLabel(pendingRequests: number): string {
  if (pendingRequests <= 0) return "Profile";
  return pendingRequests === 1
    ? "Profile, 1 friend request"
    : `Profile, ${pendingRequests} friend requests`;
}

/** The Profile page's way into the friends list. */
export function friendCountLabel(count: number): string {
  if (count === 0) return "No friends yet";
  return count === 1 ? "1 friend" : `${count} friends`;
}
