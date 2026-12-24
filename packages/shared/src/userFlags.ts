// Rules for `user_flags` values that more than one request can write. Pure,
// and shared so the client that reads a flag and the server that stores it
// agree on what it says.

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** What a `USER_FLAG_KEYS.pokeAlertsInvite` value says about the inbox card. */
export interface PokeAlertsInviteProgress {
  /** Turn on or the X was tapped, on any device. */
  answered: boolean;
  /** Visits the card was seen on. */
  shown: number;
}

/** Read leniently: another client, or an older one, may have written the value. */
export function pokeAlertsInviteProgress(value: unknown): PokeAlertsInviteProgress {
  if (value === undefined) return { answered: false, shown: 0 };
  // A value nobody can read was still written by an invite: treat it as
  // answered rather than ask again.
  if (!isRecord(value)) return { answered: true, shown: 0 };
  const shown =
    typeof value.shown === "number" && Number.isFinite(value.shown) && value.shown > 0
      ? Math.floor(value.shown)
      : 0;
  return { answered: value.choice !== undefined && value.choice !== null, shown };
}

/**
 * The value to store when `incoming` is written over `stored` (undefined = no
 * row yet). The card writes twice, once when it is seen and once when it is
 * answered, and the two can reach the server in either order or from a device
 * that read the flag before another one answered. So a write is not a plain
 * replace:
 *   - a "seen" write (no `choice`) never replaces an answer;
 *   - the seen count never goes down.
 * Anything else is the newer write, as for every other flag.
 */
export function mergePokeAlertsInviteFlag(stored: unknown, incoming: unknown): unknown {
  const before = pokeAlertsInviteProgress(stored);
  const after = pokeAlertsInviteProgress(incoming);
  const kept = before.answered && !after.answered ? stored : incoming;
  const shown = Math.max(before.shown, after.shown);
  return isRecord(kept) && pokeAlertsInviteProgress(kept).shown !== shown
    ? { ...kept, shown }
    : kept;
}
