// Where a tapped push goes. Pure so the rule is testable; the response
// listener in `pushNotifications.ts` hands each tap's `data` through it.
//
// Every push carries `data.url` (apps/backend/src/lib/nudges.ts and friends).
// A challenge's url names its day (`highscore:///games/<id>?date=<periodKey>`);
// that day is only the day to play while it is the viewer's own today
// (`isChallengeDayCurrent`, the same rule as the landing, the game detail and
// the inbox), so a challenge from a day that is over, or a day ahead of the
// viewer, opens today. Pokes and everything else keep their url.

import { isChallengeDayCurrent } from "@workshop/shared/challengeLinks";

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** The url to open for a tapped notification's `data`; null when it has none. */
export function notificationTapUrl(
  data: Record<string, unknown> | null,
  today: string,
): string | null {
  const url = str(data?.url);
  if (!url || !data) return url;
  const periodKey = str(data.periodKey);
  if (data.kind !== "challenge" || !periodKey || isChallengeDayCurrent(periodKey, today)) {
    return url;
  }
  const q = url.indexOf("?");
  if (q < 0) return url;
  const params = new URLSearchParams(url.slice(q + 1));
  if (!params.has("date")) return url;
  params.set("date", today);
  return `${url.slice(0, q)}?${params.toString()}`;
}
