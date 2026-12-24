import type { User } from "@workshop/shared";
import { createContext, type ReactNode, useContext } from "react";

type GamesAuthStatus =
  "loading" | "unavailable" | "signed-out" | "needs-display-name" | "signed-in";

export interface GamesRoutes {
  root: string;
  home: string;
  signIn: string;
  friends: string;
  /** Paste-any-score entry: the share flow's picker, which recognises the game from the text. */
  share: string;
  /** Find games: the catalog, what friends play, and a link typed into its search. */
  addGame: string;
  /** Find games with the Played before chip selected. */
  playedBefore: string;
  /** Manage library: reorder and remove; `gameId` opens it at that game's row. */
  manageLibrary: (gameId?: string) => string;
  /**
   * Per-game board; `date` (YYYY-MM-DD) preselects that day on its rail, and
   * `challenge` (a `/c/:token` token) shows that challenge's banner / pinned score.
   */
  game: (gameId: string, date?: string, challenge?: string) => string;
  friendProfile: (userId: string, via?: string) => string;
  /** Head-to-head between the viewer and one friend. */
  headToHead: (userId: string) => string;
}

export interface GamesRuntimeValue {
  token: string | null;
  user: User | null;
  status: GamesAuthStatus;
  appName: string;
  appScheme: string;
  routes: GamesRoutes;
}

const GamesRuntimeContext = createContext<GamesRuntimeValue | null>(null);

export function GamesRuntimeProvider({
  value,
  children,
}: {
  value: GamesRuntimeValue;
  children: ReactNode;
}) {
  return <GamesRuntimeContext.Provider value={value}>{children}</GamesRuntimeContext.Provider>;
}

export function useGamesRuntime(): GamesRuntimeValue {
  const value = useContext(GamesRuntimeContext);
  if (!value) throw new Error("useGamesRuntime must be used inside GamesRuntimeProvider");
  return value;
}
