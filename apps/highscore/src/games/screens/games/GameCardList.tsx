// Native (iOS / Android) Games-home card container: a plain virtualized list.
// A hold anywhere on a card (`REORDER_ACTIVATION.longPressMs`, the threshold
// that leaves hesitant taps alone; see packages/ui/src/reorderActivation.ts)
// opens Manage library at that game, where reordering lives.
//
// The list owns its own scroll: the header is pinned above it, outside it.

import type { HomeGame } from "@workshop/shared/games";
import { haptics, REORDER_ACTIVATION } from "@workshop/ui";
import { memo, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import type { ListRenderItemInfo } from "react-native";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { homeLayout, PullToRefresh, tokens } from "../../../theme";
import { type GameCardListProps, scrolledReporter } from "./gameCardListProps";

// The list is virtualized with cards of any height, so a card further down has
// no position until the cards before it have been measured. Keep moving to the
// last measured one, which renders the next batch, until it does.
const MEASURE_RETRY_MS = 50;
const MEASURE_MAX_TRIES = 100;
// The cards after it may not be there yet either, and the list cannot scroll
// past its end: hold the position while they arrive.
const HOLD_TRIES = 6;

function useScrollToGame(games: HomeGame[]) {
  const list = useRef<FlatList<HomeGame>>(null);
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
  onHoldCard,
  onScrolledChange,
  onRefresh,
  bottomInset = 0,
  footer = null,
  ref,
  userScroll,
}: GameCardListProps) {
  const { list, scrollToGame, stop, onScrollToIndexFailed } = useScrollToGame(games);
  useImperativeHandle(ref, () => ({ scrollToGame }));
  const reportScroll = useMemo(() => scrolledReporter(onScrolledChange), [onScrolledChange]);
  return (
    <PullToRefresh onRefresh={onRefresh}>
      <FlatList
        ref={list}
        onScrollToIndexFailed={onScrollToIndexFailed}
        onScrollBeginDrag={() => {
          stop();
          userScroll?.onScrollBeginDrag();
        }}
        onScroll={(e) => reportScroll(e.nativeEvent.contentOffset.y)}
        scrollEventThrottle={32}
        data={games}
        keyExtractor={keyExtractor}
        renderItem={({ item }: ListRenderItemInfo<HomeGame>) => (
          <HoldableCard game={item} render={renderCard} onHold={onHoldCard} />
        )}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: tokens.space.lg + bottomInset },
        ]}
        testID="games-home-list"
        ListFooterComponent={footer ? <View>{footer}</View> : undefined}
      />
    </PullToRefresh>
  );
}

function keyExtractor(game: HomeGame): string {
  return game.gameId;
}

interface HoldableCardProps {
  game: HomeGame;
  render: GameCardListProps["renderCard"];
  onHold: GameCardListProps["onHoldCard"];
}

// The card's own Pressables (cover / Play / title / standings) take
// `onLongPressBody`; this transparent wrapper catches a hold on the gaps
// between them. `accessible={false}` keeps the inner buttons reachable by
// VoiceOver.
const HoldableCard = memo(function HoldableCard({ game, render, onHold }: HoldableCardProps) {
  const onLongPressBody = () => {
    haptics.selection();
    onHold(game);
  };
  return (
    <Pressable
      onLongPress={onLongPressBody}
      delayLongPress={REORDER_ACTIVATION.longPressMs}
      accessible={false}
    >
      {render(game, onLongPressBody)}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  listContent: {
    paddingHorizontal: homeLayout.horizontalInset,
    paddingTop: homeLayout.contentTopGap,
  },
});
