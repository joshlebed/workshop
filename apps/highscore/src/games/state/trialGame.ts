// Today's trial (`lib/trialGame.ts`) in the device cache, shared by every
// mounted screen: the game's page starts it, the Games home shows it, and
// whichever sees the game in My Games first ends it.

import type { Game } from "@workshop/shared/games";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { deviceCacheGet, deviceCacheRemove, deviceCacheSet } from "../../lib/deviceCache";
import {
  readTrialGame,
  serializeTrialGame,
  TRIAL_GAME_KEY,
  type TrialGame,
} from "../lib/trialGame";
import { useViewDay } from "./viewDay";

const listeners = new Set<() => void>();
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function changed(): void {
  for (const listener of listeners) listener();
}
const read = () => deviceCacheGet(TRIAL_GAME_KEY);

/** Also part of leaving an account (`hooks/useAuth.tsx`). */
export function forgetTrialGame(): void {
  deviceCacheRemove(TRIAL_GAME_KEY);
  changed();
}

export function useTrialGame(
  userId: string | undefined,
  /** True once this screen knows the game is in My Games, which ends its trial. */
  inLibrary: (gameId: string) => boolean,
): {
  trial: TrialGame | null;
  start: (game: Pick<Game, "id" | "title" | "url">) => void;
  stop: () => void;
} {
  const { today } = useViewDay();
  const raw = useSyncExternalStore(subscribe, read, read);
  const trial = useMemo(() => readTrialGame(raw, userId, today), [raw, userId, today]);
  const added = trial !== null && inLibrary(trial.id);
  useEffect(() => {
    if (added) forgetTrialGame();
  }, [added]);
  const start = useCallback(
    (game: Pick<Game, "id" | "title" | "url">) => {
      if (!userId) return;
      deviceCacheSet(TRIAL_GAME_KEY, serializeTrialGame({ userId, day: today }, game));
      changed();
    },
    [userId, today],
  );
  return { trial: added ? null : trial, start, stop: forgetTrialGame };
}
