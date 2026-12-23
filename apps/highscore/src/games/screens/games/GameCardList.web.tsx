// Web Games-home card container — @dnd-kit drag-to-reorder over My Games.
//
// Mirrors `ItemList.web.tsx`'s ordered-section wiring (same sensors, same
// activation feel, same `stripButtonRole` workaround) for a single flat
// ordered list: every card is sortable, there are no sections.

import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { MyGame } from "@workshop/shared/games";
import { REORDER_ACTIVATION } from "@workshop/ui";
import { useCallback, useImperativeHandle, useMemo, useRef } from "react";
import {
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  View,
  type ViewInstance,
} from "react-native";
import { homeLayout, PullToRefresh, tokens } from "../../../theme";
import type { GameCardListProps } from "./gameCardListProps";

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
  // Two sensors, never one with mixed activation (see ItemList.web.tsx):
  // MouseSensor stays snappy on desktop; TouchSensor's delay+tolerance lets
  // a swipe scroll and a press-and-hold reorder. Thresholds are shared with
  // the native long-press (`REORDER_ACTIVATION`): once a sensor activates,
  // dnd-kit stops the trailing `click`, so the card's Pressables never fire —
  // a threshold inside normal tap variance reads as "the tap did nothing".
  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: { distance: REORDER_ACTIVATION.mouseDistancePx },
    }),
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: REORDER_ACTIVATION.longPressMs,
        tolerance: REORDER_ACTIVATION.touchTolerancePx,
      },
    }),
  );
  const ids = useMemo(() => games.map((g) => g.gameId), [games]);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;
      const fromIndex = games.findIndex((g) => g.gameId === active.id);
      const toIndex = games.findIndex((g) => g.gameId === over.id);
      if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
      onReorder({ fromIndex, toIndex });
    },
    [games, onReorder],
  );

  return (
    <DndContext sensors={sensors} onDragEnd={handleDragEnd} collisionDetection={closestCenter}>
      <PullToRefresh onRefresh={onRefresh}>
        <ScrollView
          ref={scroller}
          {...userScroll}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: tokens.space.lg + bottomInset },
          ]}
          testID="games-home-list"
        >
          <SortableContext items={ids} strategy={verticalListSortingStrategy}>
            {games.map((game) => (
              <SortableCard key={game.gameId} game={game} render={renderCard} cardRef={cardRef} />
            ))}
          </SortableContext>
          {footer}
        </ScrollView>
      </PullToRefresh>
    </DndContext>
  );
}

interface SortableCardProps {
  game: MyGame;
  render: GameCardListProps["renderCard"];
  cardRef: (gameId: string, node: ViewInstance | null) => void;
}

// Whole-card drag target: listeners on the wrapper; a press-and-hold reorders,
// a tap falls through to the card's own Pressables.
function SortableCard({ game, render, cardRef }: SortableCardProps) {
  const { setNodeRef, transform, transition, listeners, attributes, isDragging } = useSortable({
    id: game.gameId,
  });

  const { gameId } = game;
  const setRef = useCallback(
    (node: ViewInstance | null) => {
      setNodeRef(node as unknown as HTMLElement | null);
      cardRef(gameId, node);
    },
    [setNodeRef, cardRef, gameId],
  );

  // `touchAction: "pan-y"` lets vertical scroll pass through until the
  // long-press activation fires (TouchSensor delay+tolerance).
  const webStyle = {
    transform: CSS.Transform.toString(transform) ?? undefined,
    transition: transition ?? undefined,
    touchAction: "pan-y",
    userSelect: "none",
  } as unknown as object;

  // Strip `role`/`tabIndex` from dnd-kit's a11y attributes — react-native-web
  // turns `role="button"` on a View into an HTML <button>, nesting around the
  // card's inner Pressables (also <button>s). Touch/mouse sensors only here,
  // so dropping them is safe. Same workaround as ItemList.web.tsx.
  const wrapperAttributes = stripButtonRole(attributes);

  return (
    <View
      ref={setRef}
      style={webStyle}
      {...((listeners ?? {}) as unknown as Record<string, unknown>)}
      {...(wrapperAttributes as unknown as Record<string, unknown>)}
    >
      {render(game, isDragging)}
    </View>
  );
}

function stripButtonRole(attributes: unknown): Record<string, unknown> {
  if (!attributes || typeof attributes !== "object") return {};
  const { role: _role, tabIndex: _tabIndex, ...rest } = attributes as Record<string, unknown>;
  return rest;
}

const styles = StyleSheet.create({
  listContent: {
    paddingHorizontal: homeLayout.horizontalInset,
    paddingTop: homeLayout.contentTopGap,
  },
});
