// Shared props between the native (`GameCardList.tsx`,
// react-native-reorderable-list) and web (`GameCardList.web.tsx`, @dnd-kit)
// implementations of the Games-home card container.

import type { MyGame } from "@workshop/shared/games";
import type { ReactNode, Ref } from "react";

export interface GameReorderEvent {
  fromIndex: number;
  toIndex: number;
}

export interface GameCardListHandle {
  /** Bring a game's card to the top of the list, however far down it is. */
  scrollToGame: (gameId: string, animated: boolean) => void;
}

export interface GameCardListProps {
  ref?: Ref<GameCardListHandle>;
  /** Handlers that tell the caller the player moved the list themselves. */
  userScroll?: { onScrollBeginDrag: () => void };
  /** My Games in my order — every card is reorderable. */
  games: MyGame[];
  /**
   * Renders one card. `onLongPressBody` is supplied by the native drag
   * wrapper (long-press activates reorder); web drags via wrapper pointer
   * listeners and passes none.
   */
  renderCard: (game: MyGame, isDragging: boolean, onLongPressBody?: () => void) => ReactNode;
  onReorder: (event: GameReorderEvent) => void;
  onRefresh: () => Promise<unknown>;
  /** Extra tail padding so the last card clears a bar floating over the list. */
  bottomInset?: number;
  /** Scroll content under the last card (the "Add more games" card). Never a drag item. */
  footer?: ReactNode;
}
