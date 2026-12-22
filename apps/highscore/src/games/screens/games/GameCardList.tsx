// Native (iOS / Android) Games-home card container.
//
// Mirrors `ItemList.tsx`'s ordered-section wiring for a single flat ordered
// list: long-press anywhere on a card (except the kebab menu) activates reorder
// via `useReorderableDrag()` (`REORDER_ACTIVATION.longPressMs`, matched to the
// web TouchSensor delay — see packages/ui/src/reorderActivation.ts for why a
// shorter hold ate taps).
//
// The list owns its own scroll. It used to be a `NestedReorderableList` inside a
// `ScrollViewContainer` — the library's nesting API — but Games home has no
// sibling content to co-scroll (the header is pinned above the list, outside
// it), so the outer ScrollView bought nothing and cost two things: RN's
// VirtualizedList dev check fired "VirtualizedLists should never be nested
// inside plain ScrollViews with the same orientation" on every launch, and
// `scrollable={false}` disabled windowing, mounting every card up front.

import type { MyGame } from "@workshop/shared/games";
import { haptics, REORDER_ACTIVATION, REORDER_AUTOSCROLL } from "@workshop/ui";
import { memo, useEffect, useImperativeHandle, useRef } from "react";
import type { FlatList, ListRenderItemInfo } from "react-native";
import { Pressable, StyleSheet, View } from "react-native";
import ReorderableList, {
  type ReorderableListReorderEvent,
  useIsActive,
  useReorderableDrag,
} from "react-native-reorderable-list";
import { homeLayout, PullToRefresh, tokens } from "../../../theme";
import type { GameCardListProps } from "./gameCardListProps";

// The list is virtualized with cards of any height, so a card further down has
// no position until the cards before it have been measured. Keep moving to the
// last measured one, which renders the next batch, until it does.
const MEASURE_RETRY_MS = 50;
const MEASURE_MAX_TRIES = 100;
// The cards after it may not be there yet either, and the list cannot scroll
// past its end: hold the position while they arrive.
const HOLD_TRIES = 6;

function useScrollToGame(games: MyGame[]) {
  const list = useRef<FlatList<MyGame>>(null);
  const latest = useRef(games);
  latest.current = games;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lastMeasured = useRef<number | null>(null);
  const stop = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);

  const scrollToGame = (gameId: string, animated: boolean) => {
    stop();
    let jumped = !animated;
    let held = 0;
    const attempt = (tries: number) => {
      const index = latest.current.findIndex((g) => g.gameId === gameId);
      if (index < 0 || !list.current || tries > MEASURE_MAX_TRIES) return;
      lastMeasured.current = null;
      const viewOffset = homeLayout.contentTopGap;
      list.current.scrollToIndex({ index, viewOffset, animated: !jumped });
      // Set synchronously by `onScrollToIndexFailed`.
      const measured = lastMeasured.current;
      if (measured !== null) {
        jumped = true;
        if (measured > 0) list.current.scrollToIndex({ index: measured, animated: false });
      } else if (!jumped || ++held >= HOLD_TRIES) return;
      timer.current = setTimeout(() => attempt(tries + 1), MEASURE_RETRY_MS);
    };
    attempt(0);
  };

  return {
    list,
    scrollToGame,
    stop,
    onScrollToIndexFailed: (info: { highestMeasuredFrameIndex: number }) => {
      lastMeasured.current = info.highestMeasuredFrameIndex;
    },
  };
}

export function GameCardList({
  games,
  renderCard,
  onReorder,
  onRefresh,
  bottomInset = 0,
  footer = null,
  ref,
  userScroll,
}: GameCardListProps) {
  const { list, scrollToGame, stop, onScrollToIndexFailed } = useScrollToGame(games);
  useImperativeHandle(ref, () => ({ scrollToGame }));
  return (
    <PullToRefresh onRefresh={onRefresh}>
      <ReorderableList
        ref={list}
        onScrollToIndexFailed={onScrollToIndexFailed}
        onScrollBeginDrag={() => {
          stop();
          userScroll?.onScrollBeginDrag();
        }}
        data={games}
        keyExtractor={keyExtractor}
        renderItem={({ item }: ListRenderItemInfo<MyGame>) => (
          <DraggableCard game={item} render={renderCard} />
        )}
        onReorder={({ from, to }: ReorderableListReorderEvent) =>
          onReorder({ fromIndex: from, toIndex: to })
        }
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: tokens.space.lg + bottomInset },
        ]}
        testID="games-home-list"
        ListFooterComponent={footer ? <View>{footer}</View> : undefined}
        autoscrollThreshold={REORDER_AUTOSCROLL.threshold}
        autoscrollSpeedScale={REORDER_AUTOSCROLL.speedScale}
        shouldUpdateActiveItem
      />
    </PullToRefresh>
  );
}

function keyExtractor(game: MyGame): string {
  return game.gameId;
}

interface DraggableCardProps {
  game: MyGame;
  render: GameCardListProps["renderCard"];
}

// Whole-card reorder target — see ItemList.tsx's DraggableGameCard. The card's
// own Pressables (cover / Play / title / standings) take
// `onLongPressBody`; this transparent wrapper catches a long-press on the gaps
// between them. The kebab menu stays out so a press there opens the menu, not a
// drag. `accessible={false}` keeps the inner buttons reachable by VoiceOver.
const DraggableCard = memo(function DraggableCard({ game, render }: DraggableCardProps) {
  const drag = useReorderableDrag();
  const isActive = useIsActive();
  const onLongPressBody = () => {
    haptics.selection();
    drag();
  };
  return (
    <Pressable
      onLongPress={onLongPressBody}
      delayLongPress={REORDER_ACTIVATION.longPressMs}
      accessible={false}
    >
      {render(game, isActive, onLongPressBody)}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  listContent: {
    paddingHorizontal: homeLayout.horizontalInset,
    paddingTop: homeLayout.contentTopGap,
  },
});
