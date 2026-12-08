// The one builder for a game's detail URL (`/games/:id`), behind
// `routes.game`. Pure so the param names are pinned by a test: slice 07's
// challenge landings navigate with exactly `?date=<day>&challenge=<token>`.

/**
 * `/games/<id>`, with `?date=<YYYY-MM-DD>` to open that day on the rail and
 * `challenge=<token>` when the viewer arrived from a challenge link (the board
 * resolves it for the banner and the pinned score).
 */
export function gameRoute(gameId: string, date?: string, challenge?: string): string {
  const params: string[] = [];
  if (date) params.push(`date=${encodeURIComponent(date)}`);
  if (challenge) params.push(`challenge=${encodeURIComponent(challenge)}`);
  return `/games/${encodeURIComponent(gameId)}${params.length > 0 ? `?${params.join("&")}` : ""}`;
}
