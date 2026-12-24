// Shared props between the native (`LibraryList.tsx`: reorderable list with
// swipe rows) and web (`LibraryList.web.tsx`: @dnd-kit) Manage library lists.

import type { MyGame } from "@workshop/shared/games";
import type { ReactNode } from "react";

export interface LibraryListProps {
  /** My Games in my order. */
  games: MyGame[];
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

/** How long a row opened at (`focusGameId`) stays marked. */
export const FOCUS_MARK_MS = 1600;
