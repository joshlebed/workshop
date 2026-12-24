// Shared props between the native (`LibraryList.tsx`: reorderable list with
// swipe rows) and web (`LibraryList.web.tsx`: @dnd-kit) Manage library lists.

import type { MyGame } from "@workshop/shared/games";
import { type ReactNode, useEffect, useRef } from "react";

export interface LibraryListProps {
  /** The games to show, in the order shown. */
  games: MyGame[];
  /** `games` is the whole library in my order: drag and Top / Bottom are on. */
  reorderable: boolean;
  /** The quiet line under a game. */
  rowLine: (game: MyGame) => string;
  /** Names the sort and filter shown: the list goes back to its top when it changes. */
  viewKey: string;
  /** Open at this game's row and mark it for a moment. */
  focusGameId?: string | null;
  onReorder: (event: { fromIndex: number; toIndex: number }) => void;
  /** A tap on a row: its actions. */
  onOpenActions: (game: MyGame) => void;
  /** Swipe actions (native). */
  onRemove: (game: MyGame) => void;
  onMoveToEdge: (game: MyGame, edge: "top" | "bottom") => void;
  onRefresh: () => Promise<unknown>;
  bottomInset?: number;
  /** Scroll content above the first row and under the last. Never drag items. */
  header?: ReactNode;
  footer?: ReactNode;
}

/** Runs `toTop` each time the view changes, never on the first one. */
export function useTopOnViewChange(viewKey: string, toTop: () => void) {
  const shown = useRef(viewKey);
  useEffect(() => {
    if (shown.current === viewKey) return;
    shown.current = viewKey;
    toTop();
  });
}

/** How long a row opened at (`focusGameId`) stays marked. */
export const FOCUS_MARK_MS = 1600;
