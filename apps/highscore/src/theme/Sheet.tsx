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
  StyleSheet,
  View,
  type ViewStyle,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, {
  Easing,
  runOnJS,
  type SharedValue,
  useAnimatedStyle,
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
  /** Opt into swipe dismissal from the handle and this non-interactive header only. */
  draggableHeader?: React.ReactNode;
  children: React.ReactNode;
  contentStyle?: ViewStyle;
  testID?: string;
}

const ENTER_DURATION_MS = 280;
const EXIT_DURATION_MS = 220;
const SHEET_OFFSCREEN_PX = 600;

export function Sheet({
  visible,
  onRequestClose,
  onClosed,
  draggableHeader,
  children,
  contentStyle,
  testID,
}: SheetProps) {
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
    transform: [{ translateY: (1 - progress.value) * SHEET_OFFSCREEN_PX }],
  }));

  return (
    <RNModal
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
          accessibilityLabel="Close sheet"
          style={styles.backdropPress}
          onPress={onRequestClose}
        />
        <KeyboardAvoidingView
          pointerEvents="box-none"
          style={styles.sheetHost}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <ToastOverlay closing={!visible} />
          <Animated.View pointerEvents="box-none" style={sheetStyle}>
            <View style={[styles.sheet, contentStyle]}>
              {draggableHeader ? (
                <DragHeader progress={progress} visible={visible} onRequestClose={onRequestClose}>
                  {draggableHeader}
                </DragHeader>
              ) : (
                <View style={styles.handle} />
              )}
              {children}
            </View>
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
    </RNModal>
  );
}

function DragHeader({
  progress,
  visible,
  onRequestClose,
  children,
}: Pick<SheetProps, "visible" | "onRequestClose" | "children"> & {
  progress: SharedValue<number>;
}) {
  // Scrub the existing animation so a dismissal continues from the release point.
  const drag = Gesture.Pan()
    .enabled(visible)
    .activeOffsetY(6)
    .failOffsetX([-16, 16])
    .onUpdate(({ translationY }) => {
      progress.value = 1 - Math.min(1, Math.max(0, translationY) / SHEET_OFFSCREEN_PX);
    })
    .onEnd(({ translationY, velocityY }, success) => {
      if (success && (translationY >= 80 || (translationY >= 20 && velocityY >= 800))) {
        runOnJS(onRequestClose)();
      } else if (visible) {
        progress.value = withTiming(1, { duration: 180, easing: Easing.out(Easing.cubic) });
      }
    });

  return (
    <GestureDetector gesture={drag}>
      <View style={styles.dragHeader}>
        <View style={styles.handle} />
        {children}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  // Include the sheet's top and side padding in the touch target.
  dragHeader: {
    marginHorizontal: -tokens.space.xl,
    paddingHorizontal: tokens.space.xl,
    marginTop: -tokens.space.md,
    paddingTop: tokens.space.md,
    gap: tokens.space.lg,
  },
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
  sheet: {
    backgroundColor: tokens.bg.elevated,
    borderRadius: tokens.radius.sm,
    borderColor: tokens.border.default,
    borderTopWidth: tokens.bezel,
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
