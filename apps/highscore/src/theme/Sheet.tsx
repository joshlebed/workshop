// HighScore-owned Sheet: same keyboard/animation machinery as the shared
// `@workshop/ui` Sheet (backdrop close target stays a sibling behind the
// content — see the Sheet note in the root CLAUDE.md; `pointerEvents` must be
// the prop, not a style key, or the host view swallows backdrop taps on web),
// restyled to the
// Neon Signage spec: surface.2 fill, sharp corners, 2px purple bezel.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  Modal as RNModal,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, {
  type AnimatedRef,
  Easing,
  measure,
  runOnJS,
  type SharedValue,
  useAnimatedStyle,
  useScrollOffset,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { ToastOverlay } from "./Toast";
import { tokens } from "./tokens";

export interface SheetProps {
  visible: boolean;
  onRequestClose: () => void;
  /** Fires after the exit animation completes — chain follow-up Sheets here. */
  onClosed?: () => void;
  /** Allow swiping anywhere, yielding to the list when it can scroll toward the top. */
  swipeToDismiss?: {
    listRef: AnimatedRef<ScrollViewInstance>;
    listGesture: ReturnType<typeof Gesture.Native>;
    /**
     * Never swipe from the list or anything below it, even at its top. For a sheet of
     * text fields, whose own scrolling and text selection drag the same way.
     */
    listKeepsTouches?: boolean;
  };
  children: React.ReactNode;
  /** Disable when the sheet already owns a scrolling list. */
  scrollable?: boolean;
  contentStyle?: ViewStyle;
  /** Reserve space above tall lists when the keyboard reduces the available height. */
  topInset?: number;
  testID?: string;
}

// NativeViewGestureHandler forces touch-action: auto on web, which consumes
// downward pulls at the top of a scrollable list. Let CSS own web scrolling.
/** Wraps the list passed to `swipeToDismiss`. */
export const SheetListGesture =
  Platform.OS === "web"
    ? ({ children }: { children: React.ReactNode }) => children
    : GestureDetector;

const ENTER_DURATION_MS = 280;
const EXIT_DURATION_MS = 220;
const SHEET_OFFSCREEN_PX = 600;

export function Sheet({
  visible,
  onRequestClose,
  onClosed,
  swipeToDismiss,
  children,
  contentStyle,
  topInset,
  scrollable = true,
  testID,
}: SheetProps) {
  const { height, width } = useWindowDimensions();
  const travel = Math.max(height, SHEET_OFFSCREEN_PX);
  const [rendered, setRendered] = useState(visible);
  const progress = useSharedValue(visible ? 1 : 0);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;

  const handleExitComplete = useCallback(() => {
    setRendered(false);
    onClosedRef.current?.();
  }, []);

  useEffect(() => {
    if (visible) {
      setRendered(true);
      progress.value = withTiming(1, {
        duration: ENTER_DURATION_MS,
        easing: Easing.out(Easing.cubic),
      });
      return;
    }
    progress.value = withTiming(
      0,
      { duration: EXIT_DURATION_MS, easing: Easing.in(Easing.cubic) },
      (finished) => {
        if (finished) runOnJS(handleExitComplete)();
      },
    );
  }, [visible, progress, handleExitComplete]);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.value }));
  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - progress.value) * travel }],
  }));

  const body = (
    <>
      <View style={styles.handle} />
      {children}
    </>
  );
  const card = (
    <View style={[styles.sheet, width >= 740 && styles.floating]}>
      {scrollable && !swipeToDismiss ? (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[styles.content, contentStyle]}
          keyboardShouldPersistTaps="handled"
          bounces={false}
        >
          {body}
        </ScrollView>
      ) : (
        <View style={[styles.content, contentStyle]}>{body}</View>
      )}
    </View>
  );

  return (
    <RNModal
      supportedOrientations={["portrait", "portrait-upside-down", "landscape"]}
      visible={rendered}
      onRequestClose={onRequestClose}
      transparent
      animationType="none"
      testID={testID}
    >
      <View style={styles.modalRoot}>
        <Animated.View pointerEvents="none" style={[styles.backdrop, backdropStyle]} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          style={styles.backdropPress}
          onPress={onRequestClose}
        />
        <KeyboardAvoidingView
          pointerEvents="box-none"
          style={[
            styles.sheetHost,
            width >= 740 && styles.centered,
            topInset ? { paddingTop: topInset } : null,
          ]}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <ToastOverlay closing={!visible} />
          <Animated.View pointerEvents="box-none" style={[styles.frame, sheetStyle]}>
            {swipeToDismiss ? (
              <DraggableSheet
                {...swipeToDismiss}
                progress={progress}
                travel={travel}
                visible={visible}
                onRequestClose={onRequestClose}
              >
                {card}
              </DraggableSheet>
            ) : (
              card
            )}
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
    </RNModal>
  );
}

function DraggableSheet({
  listRef,
  listGesture,
  listKeepsTouches = false,
  progress,
  travel,
  visible,
  onRequestClose,
  children,
}: Pick<SheetProps, "visible" | "onRequestClose" | "children"> &
  NonNullable<SheetProps["swipeToDismiss"]> & {
    progress: SharedValue<number>;
    travel: number;
  }) {
  const offset = useScrollOffset(listRef);
  const scrolling = useSharedValue(false);
  const dragged = useSharedValue(false);
  // Scrub the existing animation so a dismissal continues from the release point.
  const drag = Gesture.Pan()
    .enabled(visible)
    .blocksExternalGesture(listGesture)
    .onTouchesDown(({ allTouches }) => {
      // Decide once at touch-down. Scrolling back to the first row must never
      // turn into a dismissal midway through that same gesture.
      const list = listKeepsTouches || offset.value > 0 ? measure(listRef) : null;
      const touch = allTouches[0];
      scrolling.value = !!(
        list &&
        touch &&
        touch.absoluteY >= list.pageY &&
        (listKeepsTouches ||
          (touch.absoluteY < list.pageY + list.height &&
            touch.absoluteX >= list.pageX &&
            touch.absoluteX < list.pageX + list.width))
      );
    })
    .onTouchesMove((_, manager) => {
      if (scrolling.value) manager.fail();
    })
    .activeOffsetY(6)
    .failOffsetY(-6)
    .failOffsetX([-16, 16])
    .onStart(() => {
      dragged.value = true;
    })
    .onUpdate(({ translationY }) => {
      progress.value = 1 - Math.min(1, Math.max(0, translationY) / travel);
    })
    .onEnd(({ translationY, velocityY }, success) => {
      if (success && (translationY >= 80 || (translationY >= 20 && velocityY >= 800))) {
        runOnJS(onRequestClose)();
      } else if (visible) {
        progress.value = withTiming(1, { duration: 180, easing: Easing.out(Easing.cubic) });
      }
    });

  const sheet = <GestureDetector gesture={drag}>{children}</GestureDetector>;
  if (Platform.OS !== "web") return sheet;

  // Browsers can click the button that moved along with the pointer. Native
  // press handlers already cancel when the pan takes over.
  return (
    <div
      style={{ display: "contents" }}
      onPointerDownCapture={() => {
        dragged.value = false;
      }}
      onClickCapture={(event) => {
        if (dragged.value && event.detail > 0) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      {sheet}
    </div>
  );
}

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
  },
  backdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.7)",
  },
  backdropPress: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  sheetHost: {
    flex: 1,
    justifyContent: "flex-end",
    zIndex: 1,
  },
  centered: { justifyContent: "center", paddingVertical: tokens.space.lg },
  floating: { borderBottomWidth: tokens.bezel },
  frame: { width: "100%", maxWidth: 560, alignSelf: "center", maxHeight: "100%", flexShrink: 1 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  sheet: {
    flexShrink: 1,
    backgroundColor: tokens.bg.elevated,
    borderRadius: tokens.radius.sm,
    borderColor: tokens.border.default,
    borderTopWidth: tokens.bezel,
    borderLeftWidth: tokens.bezel,
    borderRightWidth: tokens.bezel,
  },
  content: {
    flexShrink: 1,
    paddingHorizontal: tokens.space.xl,
    paddingTop: tokens.space.md,
    paddingBottom: tokens.space.xxl,
    gap: tokens.space.lg,
  },
  handle: {
    alignSelf: "center",
    width: 32,
    height: 4,
    borderRadius: tokens.radius.sm,
    backgroundColor: tokens.border.default,
  },
});
