import type { MyFeedbackThread, PlayerMessage } from "@workshop/shared/feedback";

export type Original = Pick<PlayerMessage, "id" | "body" | "createdAt" | "images">;

export function posts(original: Original | null, replies: readonly PlayerMessage[]) {
  return original ? [{ ...original, fromAdmin: false }, ...replies] : replies;
}

function sameDay(a: Date, b: Date) {
  return a.toDateString() === b.toDateString();
}

export function dayLabel(date: Date, today = new Date()) {
  if (sameDay(date, today)) return "Today";
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (sameDay(date, yesterday)) return "Yesterday";
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== today.getFullYear() && { year: "numeric" }),
  });
}

export function clock(date: Date) {
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

// Consecutive messages from the same writer share an avatar and a timestamp.
// A change of admin or a local midnight always starts a fresh group.
function continues(a: PlayerMessage | undefined, b: PlayerMessage | undefined) {
  if (!a || !b || a.fromAdmin !== b.fromAdmin || a.adminName !== b.adminName) return false;
  const first = new Date(a.createdAt);
  const next = new Date(b.createdAt);
  return sameDay(first, next) && next.getTime() - first.getTime() < 5 * 60_000;
}

export function timeline(messages: readonly PlayerMessage[]) {
  const photos: string[] = [];
  const rows = messages.map((message, i) => {
    const before = messages[i - 1];
    const date = new Date(message.createdAt);
    const offset = photos.length;
    if (message.images) photos.push(...message.images);
    return {
      message,
      offset,
      date,
      day: !before || !sameDay(date, new Date(before.createdAt)),
      start: !continues(before, message),
      end: !continues(message, messages[i + 1]),
    };
  });
  return { rows, photos };
}

export function findInThread(thread: MyFeedbackThread, query: string) {
  const term = query.trim().toLowerCase();
  if (!term) return;
  const messages = posts(thread.feedback, thread.messages);
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.body.toLowerCase().includes(term)) return message;
  }
}

export function snippet(body: string, query: string) {
  const match = body.toLowerCase().indexOf(query.trim().toLowerCase());
  let start = Math.max(0, match - 18);
  if (start > 0) {
    const space = body.indexOf(" ", start);
    if (space >= 0 && space < match) start = space + 1;
  }
  return (start ? "…" : "") + body.slice(start).replace(/\s+/g, " ");
}
