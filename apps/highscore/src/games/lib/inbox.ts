// Pure rules for the pokes v2 inbox screen and the home header badges
// (docs/highscore-pokes-v2.md, "Inbox"). The server decides what is in the
// inbox and what is unread; this only words and groups it.

import type { InboxItem, InboxNudgeItem, PokesPerson } from "@workshop/shared/games";

/** One run of a row's sentence; `strong` runs (the name, the game) are set brighter. */
export interface InboxCopyRun {
  text: string;
  strong?: boolean;
}

/** A person's name as the inbox says it. Names fall back to "A friend" (spec, push copy). */
export function inboxName(person: Pick<PokesPerson, "displayName">): string {
  return person.displayName?.trim() || "A friend";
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
  }
}

/** The sentence as plain text (accessibility labels, tests). */
export function inboxCopyText(item: InboxItem): string {
  return inboxCopy(item)
    .map((run) => run.text)
    .join("");
}

/** The small label over a row's sentence: what kind of thing it is, at a glance. */
export function inboxKindLabel(item: InboxItem): string {
  switch (item.kind) {
    case "poke":
      return "Poke";
    case "challenge":
      return "Challenge";
    case "friend_accepted":
      return "New friend";
    case "link_joined":
      return "Joined by link";
  }
}

function isNudgeItem(item: InboxItem): item is InboxNudgeItem {
  return item.kind === "poke" || item.kind === "challenge";
}

/** A challenge the viewer has since posted that game for that day: it stays, marked Played. */
export function isPlayedChallenge(item: InboxItem): boolean {
  return item.kind === "challenge" && item.viewerScore !== null;
}

/** Where a tap on the row goes: a poke or challenge opens that game's day; the rest, the person. */
export type InboxRowTarget =
  | { kind: "game"; gameId: string; periodKey: string }
  | { kind: "profile"; userId: string };

export function inboxRowTarget(item: InboxItem): InboxRowTarget {
  if (isNudgeItem(item)) {
    return { kind: "game", gameId: item.game.id, periodKey: item.periodKey };
  }
  return { kind: "profile", userId: item.user.id };
}

/** Rows newer than the last open are new. Never opened (`null`) = everything is new. */
export function isNewInboxItem(item: Pick<InboxItem, "at">, openedAt: string | null): boolean {
  if (openedAt === null) return true;
  const at = Date.parse(item.at);
  const opened = Date.parse(openedAt);
  if (!Number.isFinite(at) || !Number.isFinite(opened)) return false;
  return at > opened;
}

export interface InboxSection {
  key: "new" | "earlier";
  title: string;
  items: InboxItem[];
}

/**
 * The screen's sections: what arrived since the last open under "New", the
 * rest under "Earlier" ("Last 7 days" when nothing is new, so the heading
 * never refers to a section that is not there). Order inside each is the
 * server's, newest first. Empty sections are dropped.
 *
 * `openedAt` is the stamp as it was when the screen opened: the screen marks
 * the inbox opened right after, and must not un-mark the rows it is showing.
 */
export function groupInbox(items: InboxItem[], openedAt: string | null): InboxSection[] {
  const fresh: InboxItem[] = [];
  const earlier: InboxItem[] = [];
  for (const item of items) (isNewInboxItem(item, openedAt) ? fresh : earlier).push(item);
  const sections: InboxSection[] = [];
  if (fresh.length > 0) sections.push({ key: "new", title: "New", items: fresh });
  if (earlier.length > 0) {
    sections.push({
      key: "earlier",
      title: fresh.length > 0 ? "Earlier" : "Last 7 days",
      items: earlier,
    });
  }
  return sections;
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
  if (pendingRequests <= 0) return "You";
  return pendingRequests === 1
    ? "You, 1 friend request"
    : `You, ${pendingRequests} friend requests`;
}

/** The You page's way into the friends list. */
export function friendCountLabel(count: number): string {
  if (count === 0) return "No friends yet";
  return count === 1 ? "1 friend" : `${count} friends`;
}
