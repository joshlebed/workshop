// Web Games-home card container: a plain scrolling list. A hold on a card
// (mouse or touch, `REORDER_ACTIVATION.longPressMs` through the card's own
// Pressables) opens Manage library at that game, where reordering lives.

import { useCallback, useImperativeHandle, useMemo, useRef } from "react";
import {
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  View,
  type ViewInstance,
} from "react-native";
import { homeLayout, PullToRefresh, tokens } from "../../../theme";
import { type GameCardListProps, scrolledReporter } from "./gameCardListProps";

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
  const scroller = useRef<ScrollViewInstance>(null);
  const cards = useRef(new Map<string, ViewInstance>());
  const cardRef = useCallback((gameId: string, node: ViewInstance | null) => {
    if (node) cards.current.set(gameId, node);
    else cards.current.delete(gameId);
  }, []);
  useImperativeHandle(ref, () => ({
    scrollToGame: (gameId, animated) => {
      const content = scroller.current?.getInnerViewRef();
      const card = cards.current.get(gameId);
      if (!content || !card) return;
      card.measureLayout(content, (_x, y) =>
        scroller.current?.scrollTo({ y: Math.max(0, y - homeLayout.contentTopGap), animated }),
      );
    },
  }));
  const reportScroll = useMemo(() => scrolledReporter(onScrolledChange), [onScrolledChange]);

  return (
    <PullToRefresh onRefresh={onRefresh}>
      <ScrollView
        ref={scroller}
        {...userScroll}
        onScroll={(e) => reportScroll(e.nativeEvent.contentOffset.y)}
        scrollEventThrottle={32}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: tokens.space.lg + bottomInset },
        ]}
        testID="games-home-list"
      >
        {games.map((game) => (
          // No text selection: a hold on a card is a gesture, not a selection.
          <View
            key={game.gameId}
            ref={(node) => cardRef(game.gameId, node)}
            style={styles.card as object}
          >
            {renderCard(game, () => onHoldCard(game))}
          </View>
        ))}
        {footer}
      </ScrollView>
    </PullToRefresh>
  );
}

const styles = StyleSheet.create({
  listContent: {
    paddingHorizontal: homeLayout.horizontalInset,
    paddingTop: homeLayout.contentTopGap,
  },
  card: { userSelect: "none" },
});
