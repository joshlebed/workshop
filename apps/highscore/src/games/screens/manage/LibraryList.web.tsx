// Web Manage library list: @dnd-kit sortable rows. A mouse drags a row from
// anywhere once it has travelled `REORDER_ACTIVATION.mouseDistancePx`; a touch
// drags at once from the grip, or after the shared hold on the row. A tap
// opens the row's actions (there is no swipe on web: Remove, Top and Bottom
// are in that sheet).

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
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  View,
  type ViewInstance,
} from "react-native";
import { PixelIcon, PullToRefresh, tokens } from "../../../theme";
import { gripStyle, LibraryRow } from "./LibraryRow";
import { FOCUS_MARK_MS, type LibraryListProps, useTopOnViewChange } from "./libraryListProps";

const GRIP = "data-library-grip";

function startedOnGrip(event: Event): boolean {
  return event.target instanceof Element && event.target.closest(`[${GRIP}]`) !== null;
}

export function LibraryList({
  games,
  reorderable,
  rowLine,
  viewKey,
  focusGameId = null,
  onReorder,
  onOpenActions,
  onRefresh,
  bottomInset = 0,
  header = null,
  footer = null,
}: LibraryListProps) {
  const scroller = useRef<ScrollViewInstance>(null);
  const rows = useRef(new Map<string, ViewInstance>());
  const rowRef = useCallback((gameId: string, node: ViewInstance | null) => {
    if (node) rows.current.set(gameId, node);
    else rows.current.delete(gameId);
  }, []);

  // Two sensors, never one with mixed activation: the mouse stays snappy, a
  // touch scrolls unless it holds. The grip skips the hold. Once a sensor
  // activates dnd-kit stops the trailing click, so the row's tap never fires.
  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: { distance: REORDER_ACTIVATION.mouseDistancePx },
    }),
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: REORDER_ACTIVATION.longPressMs,
        tolerance: REORDER_ACTIVATION.touchTolerancePx,
      },
      bypassActivationConstraint: ({ event }) => startedOnGrip(event),
    }),
  );
  const ids = useMemo(() => games.map((g) => g.gameId), [games]);

  const handleDragEnd = useCallback(
    ({ active, over }: DragEndEvent) => {
      if (!over || active.id === over.id) return;
      const fromIndex = games.findIndex((g) => g.gameId === active.id);
      const toIndex = games.findIndex((g) => g.gameId === over.id);
      if (fromIndex < 0 || toIndex < 0) return;
      onReorder({ fromIndex, toIndex });
    },
    [games, onReorder],
  );

  // Opened at a game: bring its row into view once, and mark it for a moment.
  const [markedId, setMarkedId] = useState<string | null>(null);
  const focused = useRef(false);
  const hasFocusRow = !!focusGameId && games.some((g) => g.gameId === focusGameId);
  useEffect(() => {
    if (focused.current || !hasFocusRow || !focusGameId) return;
    focused.current = true;
    setMarkedId(focusGameId);
    const content = scroller.current?.getInnerViewRef();
    const row = rows.current.get(focusGameId);
    if (content && row) {
      row.measureLayout(content, (_x, y) =>
        scroller.current?.scrollTo({ y: Math.max(0, y - 120), animated: false }),
      );
    }
    const unmark = setTimeout(() => setMarkedId(null), FOCUS_MARK_MS);
    return () => clearTimeout(unmark);
  }, [focusGameId, hasFocusRow]);

  useTopOnViewChange(viewKey, () => scroller.current?.scrollTo({ y: 0, animated: false }));

  return (
    <DndContext sensors={sensors} onDragEnd={handleDragEnd} collisionDetection={closestCenter}>
      <PullToRefresh onRefresh={onRefresh}>
        <ScrollView
          ref={scroller}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: tokens.space.lg + bottomInset }}
          testID="manage-library-list"
        >
          {header}
          <SortableContext items={ids} strategy={verticalListSortingStrategy}>
            {games.map((game) => (
              <SortableRow
                key={game.gameId}
                game={game}
                line={rowLine(game)}
                reorderable={reorderable}
                marked={markedId === game.gameId}
                rowRef={rowRef}
                onOpenActions={onOpenActions}
              />
            ))}
          </SortableContext>
          {footer}
        </ScrollView>
      </PullToRefresh>
    </DndContext>
  );
}

function SortableRow({
  game,
  line,
  reorderable,
  marked,
  rowRef,
  onOpenActions,
}: {
  game: MyGame;
  line: string;
  reorderable: boolean;
  marked: boolean;
  rowRef: (gameId: string, node: ViewInstance | null) => void;
  onOpenActions: (game: MyGame) => void;
}) {
  const { setNodeRef, transform, transition, listeners, attributes, isDragging } = useSortable({
    id: game.gameId,
    disabled: !reorderable,
  });
  const { gameId } = game;
  const setRef = useCallback(
    (node: ViewInstance | null) => {
      setNodeRef(node as unknown as HTMLElement | null);
      rowRef(gameId, node);
    },
    [setNodeRef, rowRef, gameId],
  );

  // `pan-y` lets a touch scroll the list until the hold activates the drag.
  const webStyle = {
    transform: CSS.Transform.toString(transform) ?? undefined,
    transition: transition ?? undefined,
    touchAction: "pan-y",
    userSelect: "none",
    zIndex: isDragging ? 1 : undefined,
  } as unknown as object;

  return (
    <View
      ref={setRef}
      style={webStyle}
      {...((listeners ?? {}) as unknown as Record<string, unknown>)}
      // Not while reordering is off: dnd-kit would mark the whole row
      // `aria-disabled`, and its tap still opens the actions.
      {...((reorderable ? stripButtonRole(attributes) : {}) as unknown as Record<string, unknown>)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[game.game.title, line, "actions"].filter(Boolean).join(", ")}
        onPress={() => onOpenActions(game)}
        testID={`library-row-press-${gameId}`}
      >
        <LibraryRow
          game={game}
          line={line}
          marked={marked}
          lifted={isDragging}
          trailing={
            // `touchAction: none`: a touch on the grip drags, it never scrolls.
            reorderable ? (
              <View
                style={[gripStyle, { touchAction: "none", cursor: "grab" } as object]}
                testID={`library-grip-${gameId}`}
                {...({ [GRIP]: "" } as object)}
              >
                <PixelIcon name="grip" size={24} color={tokens.text.secondary} />
              </View>
            ) : null
          }
        />
      </Pressable>
    </View>
  );
}

// react-native-web turns `role="button"` on a View into a <button>, which
// would nest around the row's own button. Same workaround as the lists in
// Workshop: pointer sensors only, so dropping the attributes is safe.
function stripButtonRole(attributes: unknown): Record<string, unknown> {
  if (!attributes || typeof attributes !== "object") return {};
  const { role: _role, tabIndex: _tabIndex, ...rest } = attributes as Record<string, unknown>;
  return rest;
}
