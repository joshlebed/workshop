export interface ShowToastInput {
  message: string;
  tone?: "default" | "success" | "danger";
  durationMs?: number;
  actionLabel?: string;
  onAction?: () => void;
  icon?: "copy" | "pencil" | "poke";
  /** A new result only. Count distinct game/day pairs in one burst. */
  score?: { scope: string; title: string };
  /** A later write can invalidate a queued action before it's shown. */
  isCurrent?: () => boolean;
  /** Keep the underlying draft alive for the lifetime of its action. */
  retain?: () => () => void;
}

export interface Toast extends ShowToastInput {
  id: number;
  scores?: string[];
}

export function interactive(t: Toast) {
  return t.tone === "danger" || !!t.actionLabel || t.durationMs === 0;
}

export function duration(t: Toast) {
  return t.durationMs ?? (t.score ? 1600 : t.tone === "danger" ? 10_000 : 5000);
}

export function currentToasts(queue: Toast[]) {
  return queue.filter((t) => t.isCurrent?.() !== false);
}

// Only queue messages that still need attention. A confirmation delayed
// behind an error would be misleading, especially after a rollback.
export function enqueue(queue: Toast[], next: Toast): Toast[] {
  const pending = currentToasts(queue);
  const first = pending[0];
  if (!interactive(next)) {
    if (first && interactive(first)) return pending;
    if (next.score) {
      const scopes = first?.scores ?? [];
      if (scopes.includes(next.score.scope)) return pending;
      const scores = [...scopes, next.score.scope];
      return [
        {
          ...next,
          scores,
          message: scores.length > 1 ? `${scores.length} scores added` : next.message,
        },
      ];
    }
    if (first?.score || (first?.message === next.message && first.tone === next.tone))
      return pending;
    return [next];
  }
  const kept = pending.filter(interactive);
  // Separate failures may have identical copy but different drafts.
  if (
    !next.onAction &&
    kept.some((t) => !t.onAction && t.tone === next.tone && t.message === next.message)
  )
    return kept;
  if (next.tone === "danger") {
    const choice = kept.findIndex((t) => t.tone !== "danger");
    if (choice >= 0) return [...kept.slice(0, choice), next, ...kept.slice(choice)];
  }
  return [...kept, next];
}
