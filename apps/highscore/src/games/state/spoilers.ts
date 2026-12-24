import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Game } from "@workshop/shared/games";
import { useCallback } from "react";
import { z } from "zod";
import { deviceCacheGet, deviceCacheSet } from "../../lib/deviceCache";
import { useViewDay } from "./viewDay";

export interface SpoilerGate {
  title: string;
  reveal: () => void;
}

const saved = z.object({ day: z.string(), games: z.array(z.string()) });

function readGames(key: string, today: string): string[] {
  try {
    const value = saved.parse(JSON.parse(deviceCacheGet(key) ?? "null"));
    return value.day === today ? value.games : [];
  } catch {
    return [];
  }
}

// A reveal belongs to the viewer and their local puzzle day. Keep a single
// day's choices on device and share changes immediately across mounted screens.
export function useSpoilers(viewerId: string | undefined) {
  const { today, viewDate } = useViewDay();
  const client = useQueryClient();
  const key = `spoilers.${viewerId}`;
  const { data: games = [] } = useQuery<string[]>({
    queryKey: [key, today],
    queryFn: skipToken,
    initialData: () => readGames(key, today),
  });
  return useCallback(
    (game: Pick<Game, "id" | "title">, played: boolean): SpoilerGate | undefined => {
      if (viewDate !== today || played || games.includes(game.id)) return;
      return {
        title: game.title,
        reveal() {
          const next = [...games, game.id];
          deviceCacheSet(key, JSON.stringify({ day: today, games: next }));
          client.setQueryData([key, today], next);
        },
      };
    },
    [client, games, key, today, viewDate],
  );
}
