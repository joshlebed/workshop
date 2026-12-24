// Shared props between the native (`GameCardList.tsx`) and web
// (`GameCardList.web.tsx`) implementations of the Games-home card container.
// The home list is read-only: reordering and removing live in Manage library.

import type { MyGame } from "@workshop/shared/games";
import type { ReactNode, Ref } from "react";

export interface GameCardListHandle {
  /** Bring a game's card to the top of the list, however far down it is. */
  scrollToGame: (gameId: string, animated: boolean) => void;
}

export interface GameCardListProps {
  ref?: Ref<GameCardListHandle>;
  /** Handlers that tell the caller the player moved the list themselves. */
  userScroll?: { onScrollBeginDrag: () => void };
  /** My Games in my order. */
  games: MyGame[];
  /** Renders one card; `onLongPressBody` is the hold, for the card's own Pressables. */
  renderCard: (game: MyGame, onLongPressBody: () => void) => ReactNode;
  /** A hold on a card (`REORDER_ACTIVATION.longPressMs`): opens Manage library there. */
  onHoldCard: (game: MyGame) => void;
  /** The list left its top, or came back to it. */
  onScrolledChange?: (scrolled: boolean) => void;
  onRefresh: () => Promise<unknown>;
  /** Extra tail padding so the last card clears a bar floating over the list. */
  bottomInset?: number;
  /** Scroll content under the last card (the "Add more games" card). */
  footer?: ReactNode;
}

/** Reports a scroll offset as "scrolled or not", once per change. */
export function scrolledReporter(onChange: ((scrolled: boolean) => void) | undefined) {
  let last = false;
  return (offsetY: number) => {
    const scrolled = offsetY > 1;
    if (scrolled === last) return;
    last = scrolled;
    onChange?.(scrolled);
  };
}
