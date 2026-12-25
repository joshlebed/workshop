// The "play, then paste when you come back" pending play (`useReturnToPaste`):
// which game the player went to play today. Module memory (it survives
// backgrounding, since the JS context stays alive), mirrored to
// `sessionStorage` on web as cheap insurance against a same-tab reload. Pure,
// so leaving an account can drop it (`forgetPendingPlay`).

export interface PendingPlay {
  itemId: string;
  periodKey: string;
  /** Which surface armed the prompt — see `UseReturnToPasteArgs.scope`. */
  scope?: string;
}

/**
 * What a surface does with the pending play when the player comes back: ask for
 * the result, drop it (from an earlier day, or already posted), or leave it to
 * the surface that armed it. `today` must be read from the clock at that
 * moment: the screen's own day is still the last render's.
 */
export function pendingPlayOnReturn(
  pending: PendingPlay | null,
  { scope, today, hasScore }: { scope: string; today: string; hasScore: (id: string) => boolean },
): "ask" | "drop" | "leave" {
  if (!pending || (pending.scope ?? "list") !== scope) return "leave";
  return pending.periodKey !== today || hasScore(pending.itemId) ? "drop" : "ask";
}

const SESSION_KEY = "workshop:pendingPlay";
let memoryPending: PendingPlay | null = null;

function readSession(): PendingPlay | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof (parsed as PendingPlay).itemId === "string" &&
      typeof (parsed as PendingPlay).periodKey === "string"
    ) {
      const p = parsed as PendingPlay;
      return {
        itemId: p.itemId,
        periodKey: p.periodKey,
        ...(typeof p.scope === "string" ? { scope: p.scope } : {}),
      };
    }
  } catch {
    /* storage disabled / quota — fall back to memory */
  }
  return null;
}

function writeSession(pending: PendingPlay | null): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    if (pending) sessionStorage.setItem(SESSION_KEY, JSON.stringify(pending));
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* best-effort */
  }
}

export function getPendingPlay(): PendingPlay | null {
  return memoryPending ?? readSession();
}

export function setPendingPlay(pending: PendingPlay | null): void {
  memoryPending = pending;
  writeSession(pending);
}

/** Leaving an account: the next one must not get this one's paste prompt. */
export function forgetPendingPlay(): void {
  setPendingPlay(null);
}
