// A Manage library row that slides sideways (native only). Left: a short
// swipe leaves Remove showing, a swipe past `fullSwipeOffset` removes the game
// on release. Right: Top and Bottom. Written on the gesture builder so it can
// run alongside the reorder list's own pan (`listPan`), which claims every
// touch on the list and would otherwise cancel a swipe as it starts.

import { haptics } from "@workshop/ui";
import { type ReactNode, useCallback, useImperativeHandle, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  runOnJS,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { bodyType, PixelIcon, Text, tokens } from "../../../theme";
import {
  fullSwipeOffset,
  LIBRARY_ROW_HEIGHT,
  SWIPE_MOVE_WIDTH,
  SWIPE_REMOVE_WIDTH,
} from "../../lib/manageLibrary";

const MOVES_WIDTH = SWIPE_MOVE_WIDTH * 2;
const SNAP_MS = 140;

/** The builder's pan, which is what the reorder list and this row both use. */
export type ListPanGesture = ReturnType<typeof Gesture.Pan>;

export interface SwipeRowHandle {
  close: () => void;
  /** The touch now on the row was a swipe: its release is not a tap. */
  swiped: () => boolean;
}

export interface SwipeRowProps {
  ref?: React.Ref<SwipeRowHandle>;
  children: ReactNode;
  /** The row's width: a full swipe is measured against it. */
  width: number;
  title: string;
  /** The reorder list's pan, which this swipe runs alongside. */
  listPan: ListPanGesture;
  /** True while a row is being dragged: swipes are ignored. */
  dragging: SharedValue<boolean>;
  /** False: no swipe right (the list is sorted or narrowed). */
  reorderable: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  /** A swipe on this row has started: other rows put their actions away. */
  onSwipeStart: () => void;
  /** This row's actions came to rest showing, or were put away by a swipe. */
  onOpenChange: (open: boolean) => void;
  onRemove: () => void;
  onMoveToEdge: (edge: "top" | "bottom") => void;
}

export function SwipeRow({
  ref,
  children,
  width,
  title,
  listPan,
  dragging,
  reorderable,
  canMoveUp,
  canMoveDown,
  onSwipeStart,
  onOpenChange,
  onRemove,
  onMoveToEdge,
}: SwipeRowProps) {
  const reduced = useReducedMotion();
  const snapMs = reduced ? 0 : SNAP_MS;
  const x = useSharedValue(0);
  const start = useSharedValue(0);
  const armed = useSharedValue(false);
  // Which actions are showing, so VoiceOver only reaches what is on screen.
  const [open, setOpen] = useState<"remove" | "moves" | null>(null);
  const armAt = fullSwipeOffset(width);
  const movesWidth = reorderable ? MOVES_WIDTH : 0;

  const close = useCallback(() => {
    x.value = withTiming(0, { duration: snapMs, easing: Easing.out(Easing.cubic) });
    setOpen(null);
  }, [x, snapMs]);
  // The pan does not always cancel the row's own press, which then ends with
  // the swipe and would count as a tap: closing the actions just opened, or
  // opening the sheet after a swipe that was taken back.
  const swiped = useRef(false);
  const touchBegan = () => {
    swiped.current = false;
  };
  const swipeBegan = () => {
    swiped.current = true;
    onSwipeStart();
  };
  useImperativeHandle(ref, () => ({ close, swiped: () => swiped.current }), [close]);

  const opened = (which: "remove" | "moves" | null) => {
    setOpen(which);
    onOpenChange(which !== null);
  };
  // Put away by one of its own buttons: the list must stop counting this row
  // as the open one, or the next tap on any row is spent closing it.
  const dismiss = () => {
    close();
    onOpenChange(false);
  };
  const tick = () => haptics.selection();

  const pan = Gesture.Pan()
    .activeOffsetX([-12, 12])
    .failOffsetY([-10, 10])
    .simultaneousWithExternalGesture(listPan)
    .onBegin(() => {
      runOnJS(touchBegan)();
    })
    .onStart(() => {
      start.value = x.value;
      armed.value = false;
      if (!dragging.value) runOnJS(swipeBegan)();
    })
    .onUpdate((e) => {
      if (dragging.value) return;
      const next = Math.max(-width, Math.min(movesWidth, start.value + e.translationX));
      x.value = next;
      const nowArmed = next <= armAt;
      if (nowArmed !== armed.value) {
        armed.value = nowArmed;
        if (nowArmed) runOnJS(tick)();
      }
    })
    .onEnd((e) => {
      if (dragging.value) return;
      const timing = { duration: snapMs, easing: Easing.out(Easing.cubic) };
      if (x.value <= armAt) {
        runOnJS(opened)(null);
        x.value = withTiming(-width, timing, (finished) => {
          if (finished) runOnJS(onRemove)();
        });
        return;
      }
      // Where the row would coast to: a flick opens or closes it.
      const coast = x.value + e.velocityX * 0.12;
      const to =
        coast < -SWIPE_REMOVE_WIDTH / 2
          ? -SWIPE_REMOVE_WIDTH
          : movesWidth > 0 && coast > movesWidth / 2
            ? movesWidth
            : 0;
      x.value = withTiming(to, timing);
      runOnJS(opened)(to < 0 ? "remove" : to > 0 ? "moves" : null);
    });

  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  // A long left swipe would otherwise uncover Top and Bottom at the far edge.
  const movesShown = useAnimatedStyle(() => ({ opacity: x.value > 0 ? 1 : 0 }));

  return (
    <View style={styles.frame}>
      <Animated.View
        style={[styles.moves, movesShown]}
        accessibilityElementsHidden={open !== "moves"}
        importantForAccessibility={open === "moves" ? "auto" : "no-hide-descendants"}
      >
        <MoveButton
          icon="chevron-up"
          label="Top"
          accessibilityLabel={`Move ${title} to top`}
          disabled={!canMoveUp}
          onPress={() => {
            dismiss();
            onMoveToEdge("top");
          }}
        />
        <MoveButton
          icon="chevron-down"
          label="Bottom"
          accessibilityLabel={`Move ${title} to bottom`}
          disabled={!canMoveDown}
          onPress={() => {
            dismiss();
            onMoveToEdge("bottom");
          }}
        />
      </Animated.View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Remove ${title} from My Games`}
        accessibilityElementsHidden={open !== "remove"}
        importantForAccessibility={open === "remove" ? "auto" : "no-hide-descendants"}
        onPress={() => {
          onOpenChange(false);
          onRemove();
        }}
        style={styles.remove}
      >
        <PixelIcon name="trash" size={24} color={tokens.text.onAccent} />
        <Text style={styles.removeLabel}>Remove</Text>
      </Pressable>
      <GestureDetector gesture={pan}>
        <Animated.View style={slide}>{children}</Animated.View>
      </GestureDetector>
    </View>
  );
}

function MoveButton({
  icon,
  label,
  accessibilityLabel,
  disabled,
  onPress,
}: {
  icon: "chevron-up" | "chevron-down";
  label: string;
  accessibilityLabel: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.move,
        pressed && styles.movePressed,
        disabled && styles.disabled,
      ]}
    >
      <PixelIcon name={icon} size={24} color={tokens.text.primary} />
      <Text style={styles.moveLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Red behind the row: all a left swipe ever uncovers.
  frame: {
    height: LIBRARY_ROW_HEIGHT,
    overflow: "hidden",
    backgroundColor: tokens.status.danger,
  },
  moves: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: MOVES_WIDTH,
    flexDirection: "row",
    backgroundColor: tokens.bg.elevated,
  },
  move: {
    width: SWIPE_MOVE_WIDTH,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    borderRightWidth: 1,
    borderRightColor: tokens.border.subtle,
  },
  movePressed: { backgroundColor: tokens.bg.raised },
  disabled: { opacity: 0.35 },
  moveLabel: { ...bodyType("semibold"), fontSize: 12, lineHeight: 16, color: tokens.text.primary },
  remove: {
    position: "absolute",
    right: 0,
    top: 0,
    bottom: 0,
    width: SWIPE_REMOVE_WIDTH,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  removeLabel: {
    ...bodyType("semibold"),
    fontSize: 12,
    lineHeight: 16,
    color: tokens.text.onAccent,
  },
});
