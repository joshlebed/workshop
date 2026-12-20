/**
 * The current calendar day in the user's locale, formatted as YYYY-MM-DD.
 * Each daily-puzzle game decides which day a play belongs to using the
 * device's local calendar; mirroring that here keeps day boundaries aligned
 * with the score the player just pasted.
 */
export function localDateKey(d: Date = new Date()): string {
  // Use date-parts directly so we don't accidentally drift into UTC via
  // toISOString() (which would put east-of-UTC users in the wrong bucket
  // for plays made near midnight).
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Milliseconds from `now` until the next local midnight (the moment
 * `localDateKey()` changes). DST-safe: built from calendar parts, not by
 * adding 24h. Always > 0.
 */
export function msUntilNextLocalMidnight(now: Date = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return Math.max(next.getTime() - now.getTime(), 1);
}

/** Add (or subtract, with negatives) `delta` days to a YYYY-MM-DD string. */
export function shiftDateKey(date: string, delta: number): string {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + delta);
  return localDateKey(dt);
}

/**
 * Human-friendly label for a date relative to today. Returns "Today",
 * "Yesterday", or a longer locale-aware date for older days. Used in the
 * game-detail screen's date strip.
 */
export function formatGameDateLabel(
  date: string,
  today: string = localDateKey(),
  weekday?: "short",
): string {
  if (date === today) return "Today";
  if (date === shiftDateKey(today, -1)) return "Yesterday";
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  // A key already represents a local calendar day. Use one explicit zone for
  // both steps, since Hermes and the iOS formatter can disagree at midnight.
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, {
    timeZone: "UTC",
    weekday,
    month: "short",
    day: "numeric",
    year: date.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric",
  });
}

/**
 * How many calendar days `date` sits behind `today` (0 = today, 1 =
 * yesterday). Future or malformed dates return 0 so callers can treat the
 * result as a safe rail offset.
 */
export function daysBack(date: string, today: string): number {
  const parse = (key: string): number | null => {
    const [y, m, d] = key.split("-").map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d).getTime();
  };
  const from = parse(date);
  const to = parse(today);
  if (from == null || to == null) return 0;
  const diff = Math.round((to - from) / 86_400_000);
  return Math.max(diff, 0);
}

/**
 * Resolve a `?date=` route param to a day the day picker can show: a valid
 * YYYY-MM-DD within `length` days of `today` (today inclusive). Anything
 * else — missing, malformed, future, older than the rail — falls back to
 * `today`, so a stale or hand-edited link never strands the board on a day
 * the rail can't select.
 */
export function resolveRailDate(
  raw: string | string[] | undefined,
  today: string,
  length: number,
): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return today;
  const oldest = shiftDateKey(today, -(length - 1));
  // Keys are zero-padded ISO dates, so string order is chronological.
  if (value > today || value < oldest) return today;
  // Reject calendar-invalid keys like 2026-02-31 (they'd never match a chip).
  return shiftDateKey(value, 0) === value ? value : today;
}
