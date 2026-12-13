import type { InboxFilter, Match, QueuePage, Report } from "@workshop/shared/feedbackDesk";

export const views: Record<InboxFilter, string> = {
  inbox: "Open",
  open: "Open",
  players: "Player last",
  replied: "You replied",
  mine: "Your reports",
  closed: "Closed",
  all: "All feedback",
  "player-last": "Player last, including you",
  waiting: "Team replied",
};
export function sectionCount(counts: QueuePage["counts"], section: NonNullable<Report["section"]>) {
  const mine = counts.mine ?? 0;
  return section === "players"
    ? counts.playerLast
    : section === "mine"
      ? mine
      : counts.inbox - counts.playerLast - mine;
}
export function excerpt(match: Match, q: string) {
  const i = match.text.toLowerCase().indexOf(q.toLowerCase());
  const start = Math.max(0, i - 12);
  return `${match.source} / ${start ? "…" : ""}${match.text.slice(start).replace(/\s+/g, " ")}`;
}
export function adjacent<T extends Pick<Report, "id">>(
  items: T[],
  id: string | undefined,
  direction = 1,
) {
  if (!items.length) return;
  const index = items.findIndex((x) => x.id === id);
  if (index < 0) return items[direction === 1 ? 0 : items.length - 1];
  if (items.length > 1) return items[(index + direction + items.length) % items.length];
}
export function chooseDestination<T extends { id: string; user: { id: string } }>(
  selected: T[],
  item: T,
) {
  const others = selected.filter((x) => x.user.id !== item.user.id);
  return selected.some((x) => x.id === item.id) ? others : [...others, item];
}
