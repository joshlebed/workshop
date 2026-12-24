// Native Manage library list: react-native-reorderable-list rows that also
// swipe (`SwipeRow`). A drag starts at once from the grip, or after a hold on
// the row (`REORDER_ACTIVATION.longPressMs`, the same hold as everywhere
// else); a tap opens the row's actions.

import type { MyGame } from "@workshop/shared/games";
import { haptics, REORDER_ACTIVATION, REORDER_AUTOSCROLL } from "@workshop/ui";
import { createContext, memo, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { FlatList, ListRenderItemInfo } from "react-native";
import { Pressable, StyleSheet, View } from "react-native";
import { Gesture } from "react-native-gesture-handler";
import { type SharedValue, useSharedValue } from "react-native-reanimated";
import ReorderableList, {
  type ReorderableListProps,
  type ReorderableListReorderEvent,
  useIsActive,
  useReorderableDrag,
} from "react-native-reorderable-list";
import { PixelIcon, PullToRefresh, tokens } from "../../../theme";
import { LIBRARY_ROW_HEIGHT } from "../../lib/manageLibrary";
import { gripStyle, LibraryRow } from "./LibraryRow";
import { FOCUS_MARK_MS, type LibraryListProps, useTopOnViewChange } from "./libraryListProps";
import { type ListPanGesture, SwipeRow, type SwipeRowHandle } from "./SwipeRow";

interface RowContext {
  listPan: ListPanGesture;
  dragging: SharedValue<boolean>;
  width: number;
  count: number;
  reorderable: boolean;
  rowLine: LibraryListProps["rowLine"];
  markedId: string | null;
  /** The one row whose actions are showing. */
  openRow: { current: SwipeRowHandle | null };
  onOpenActions: LibraryListProps["onOpenActions"];
  onRemove: LibraryListProps["onRemove"];
  onMoveToEdge: LibraryListProps["onMoveToEdge"];
  onStep: (index: number, by: -1 | 1) => void;
}
const RowContextValue = createContext<RowContext | null>(null);

// Rows before this one fit on the smallest phone without scrolling.
const FOCUS_SCROLL_FROM_INDEX = 5;

export function LibraryList({
  games,
  reorderable,
  rowLine,
  viewKey,
  focusGameId = null,
  onReorder,
  onOpenActions,
  onRemove,
  onMoveToEdge,
  onRefresh,
  bottomInset = 0,
  header = null,
  footer = null,
}: LibraryListProps) {
  const list = useRef<FlatList<MyGame>>(null);
  const listPan = useMemo(() => Gesture.Pan(), []);
  const dragging = useSharedValue(false);
  const openRow = useRef<SwipeRowHandle | null>(null);
  const [width, setWidth] = useState(0);

  // Opened at a game: bring its row into view once, and mark it for a moment.
  const [markedId, setMarkedId] = useState<string | null>(null);
  const focused = useRef(false);
  const focusIndex = focusGameId ? games.findIndex((g) => g.gameId === focusGameId) : -1;
  useEffect(() => {
    if (focused.current || focusIndex < 0 || !focusGameId) return;
    focused.current = true;
    setMarkedId(focusGameId);
    // The first few rows are on screen already: leave the list at its top.
    const scroll =
      focusIndex < FOCUS_SCROLL_FROM_INDEX
        ? undefined
        : setTimeout(
            () =>
              list.current?.scrollToIndex({
                index: focusIndex,
                viewPosition: 0.3,
                animated: false,
              }),
            0,
          );
    const unmark = setTimeout(() => setMarkedId(null), FOCUS_MARK_MS);
    return () => {
      clearTimeout(scroll);
      clearTimeout(unmark);
    };
  }, [focusGameId, focusIndex]);

  const closeOpenRow = () => {
    openRow.current?.close();
    openRow.current = null;
  };

  useTopOnViewChange(viewKey, () => {
    closeOpenRow();
    list.current?.scrollToOffset({ offset: 0, animated: false });
  });

  const context = useMemo<RowContext>(
    () => ({
      listPan,
      dragging,
      width,
      count: games.length,
      reorderable,
      rowLine,
      markedId,
      openRow,
      onOpenActions,
      onRemove,
      onMoveToEdge,
      onStep: (index, by) => onReorder({ fromIndex: index, toIndex: index + by }),
    }),
    [
      listPan,
      dragging,
      width,
      games.length,
      reorderable,
      rowLine,
      markedId,
      onOpenActions,
      onRemove,
      onMoveToEdge,
      onReorder,
    ],
  );

  return (
    <RowContextValue.Provider value={context}>
      <View style={styles.fill} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        <PullToRefresh onRefresh={onRefresh}>
          <ReorderableList
            ref={list}
            data={games}
            keyExtractor={keyExtractor}
            renderItem={renderRow}
            getItemLayout={getItemLayout}
            onScrollToIndexFailed={() => {}}
            onScrollBeginDrag={closeOpenRow}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            dragEnabled={reorderable}
            // The list reads this with the builder API; its prop is typed
            // against the gesture library's newer hook objects.
            panGesture={listPan as unknown as ReorderableListProps<MyGame>["panGesture"]}
            onDragStart={() => {
              "worklet";
              dragging.value = true;
            }}
            onDragEnd={() => {
              "worklet";
              dragging.value = false;
            }}
            onReorder={({ from, to }: ReorderableListReorderEvent) =>
              onReorder({ fromIndex: from, toIndex: to })
            }
            contentContainerStyle={{ paddingBottom: tokens.space.lg + bottomInset }}
            ListHeaderComponent={header ? <View>{header}</View> : undefined}
            ListFooterComponent={footer ? <View>{footer}</View> : undefined}
            autoscrollThreshold={REORDER_AUTOSCROLL.threshold}
            autoscrollSpeedScale={REORDER_AUTOSCROLL.speedScale}
            shouldUpdateActiveItem
            testID="manage-library-list"
          />
        </PullToRefresh>
      </View>
    </RowContextValue.Provider>
  );
}

function keyExtractor(game: MyGame): string {
  return game.gameId;
}

function getItemLayout(_data: unknown, index: number) {
  return { length: LIBRARY_ROW_HEIGHT, offset: LIBRARY_ROW_HEIGHT * index, index };
}

function renderRow({ item, index }: ListRenderItemInfo<MyGame>) {
  return <Row game={item} index={index} />;
}

const Row = memo(function Row({ game, index }: { game: MyGame; index: number }) {
  const context = useContext(RowContextValue);
  const drag = useReorderableDrag();
  const lifted = useIsActive();
  const swipe = useRef<SwipeRowHandle>(null);
  if (!context) return null;
  const { openRow, count, reorderable } = context;
  const canMoveUp = reorderable && index > 0;
  const canMoveDown = reorderable && index < count - 1;

  const closeOthers = () => {
    if (!openRow.current || openRow.current === swipe.current) return;
    openRow.current.close();
    openRow.current = null;
  };
  const startDrag = () => {
    openRow.current?.close();
    openRow.current = null;
    haptics.selection();
    drag();
  };
  const { title } = game.game;
  const line = context.rowLine(game);

  return (
    <SwipeRow
      ref={swipe}
      width={context.width}
      title={title}
      listPan={context.listPan}
      dragging={context.dragging}
      reorderable={reorderable}
      canMoveUp={canMoveUp}
      canMoveDown={canMoveDown}
      onSwipeStart={closeOthers}
      onOpenChange={(open) => {
        if (open) openRow.current = swipe.current;
        else if (openRow.current === swipe.current) openRow.current = null;
      }}
      onRemove={() => context.onRemove(game)}
      onMoveToEdge={(edge) => context.onMoveToEdge(game, edge)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={line ? `${title}, ${line}` : title}
        accessibilityHint="Opens actions for this game"
        accessibilityActions={[
          ...(canMoveUp ? [{ name: "moveUp", label: "Move up" }] : []),
          ...(canMoveDown ? [{ name: "moveDown", label: "Move down" }] : []),
          { name: "remove", label: "Remove from My Games" },
        ]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "moveUp") context.onStep(index, -1);
          else if (nativeEvent.actionName === "moveDown") context.onStep(index, 1);
          else if (nativeEvent.actionName === "remove") context.onRemove(game);
        }}
        onPress={() => {
          // The end of a swipe on this row, not a tap.
          if (swipe.current?.swiped()) return;
          // A tap with a row's actions showing puts them away.
          if (openRow.current) {
            openRow.current.close();
            openRow.current = null;
            return;
          }
          context.onOpenActions(game);
        }}
        onLongPress={reorderable ? startDrag : undefined}
        delayLongPress={REORDER_ACTIVATION.longPressMs}
        testID={`library-row-press-${game.gameId}`}
      >
        <LibraryRow
          game={game}
          line={line}
          marked={context.markedId === game.gameId}
          lifted={lifted}
          trailing={
            reorderable ? (
              <Pressable
                accessible={false}
                onPressIn={startDrag}
                style={gripStyle}
                testID={`library-grip-${game.gameId}`}
              >
                <PixelIcon name="grip" size={24} color={tokens.text.secondary} />
              </Pressable>
            ) : null
          }
        />
      </Pressable>
    </SwipeRow>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
