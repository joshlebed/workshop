// One queue, timer and animation clock, even when a Sheet takes over presentation.
import { copyToClipboard } from "@workshop/ui/clipboard";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AccessibilityInfo,
  AppState,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { useKeyboardHandler } from "react-native-keyboard-controller";
import Animated, {
  Easing,
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PixelIcon } from "./PixelIcon";
import { ScoreCheck } from "./ScoreCheck";
import { Text } from "./Text";
import {
  currentToasts,
  duration,
  enqueue,
  interactive,
  type ShowToastInput,
  type Toast,
} from "./toastQueue";
import { tokens } from "./tokens";
import { bodyType } from "./type";

interface ToastContextValue {
  showToast: (input: ShowToastInput) => void;
  retireStaleToasts: () => void;
  registerBottomInset: (px: number) => () => void;
}
const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within ToastProvider");
  return ctx;
}

interface Presentation {
  toast?: Toast;
  more: number;
  dismiss: (id: number) => void;
  hold: (id: number | null) => void;
  elapsed: SharedValue<number>;
  opacity: SharedValue<number>;
  reduced: boolean;
  bottom: number;
  keyboard: SharedValue<number>;
}
const OverlayContext = createContext<{
  presentation: Presentation;
  active?: string;
  register: (id: string) => () => void;
} | null>(null);

function usePaused() {
  const [background, setBackground] = useState(AppState.currentState === "background");
  const [reader, setReader] = useState(false);
  useEffect(() => {
    const state = AppState.addEventListener("change", (s) => setBackground(s !== "active"));
    if (Platform.OS === "web") return () => state.remove();
    void AccessibilityInfo.isScreenReaderEnabled().then(setReader);
    const sr = AccessibilityInfo.addEventListener("screenReaderChanged", setReader);
    return () => {
      state.remove();
      sr.remove();
    };
  }, []);
  return { background, reader };
}

function usePresentation(
  queue: Toast[],
  dismiss: Presentation["dismiss"],
  bottom: number,
): Presentation {
  // Stay subscribed even when there is no toast. On iOS the keyboard
  // can already be closing on the first frame after Post. Its visibility
  // only flips after dismissal, so follow the actual frame on the UI thread.
  const keyboard = useSharedValue(0);
  const track = (event: { height: number }) => {
    "worklet";
    keyboard.value = event.height;
  };
  useKeyboardHandler({ onMove: track, onInteractive: track, onEnd: track }, []);
  const toast = queue[0];
  const [held, hold] = useState<number | null>(null);
  const { background, reader } = usePaused();
  const paused = background || (toast && interactive(toast) && (reader || toast.id === held));
  const elapsed = useSharedValue(0);
  const opacity = useSharedValue(1);
  const reduced = useReducedMotion();
  const lastShown = useRef(0);
  const announced = useRef(0);

  useLayoutEffect(() => {
    if (!toast) return;
    // A count change or a resurfacing choice shouldn't replay the entrance.
    const skip = toast.id <= lastShown.current || (toast.scores?.length ?? 0) > 1;
    lastShown.current = Math.max(lastShown.current, toast.id);
    elapsed.value = skip ? 310 : 0;
    if (!skip)
      elapsed.value = withTiming(310, {
        duration: 310,
        easing: Easing.linear,
        reduceMotion: ReduceMotion.Never,
      });
    opacity.value = 1;
  }, [toast, elapsed, opacity]);

  useEffect(() => {
    if (Platform.OS === "web" || background || !toast || announced.current === toast.id) return;
    announced.current = toast.id;
    AccessibilityInfo.announceForAccessibility(announcement(toast));
  }, [toast, background]);

  useEffect(() => {
    if (!toast || !duration(toast) || paused) return;
    const ms = duration(toast);
    const fade = setTimeout(
      () => {
        opacity.value = withTiming(0, {
          duration: tokens.motion.fast,
          easing: Easing.in(Easing.quad),
        });
      },
      Math.max(0, ms - tokens.motion.fast),
    );
    const remove = setTimeout(() => dismiss(toast.id), ms);
    return () => {
      clearTimeout(fade);
      clearTimeout(remove);
      opacity.value = 1;
    };
  }, [toast, paused, opacity, dismiss]);

  return {
    toast,
    more: queue.filter((t) => t.tone === "danger").length - 1,
    elapsed,
    opacity,
    reduced,
    bottom,
    keyboard,
    dismiss,
    hold,
  };
}

function announcement(t: Toast) {
  const text = t.score ? `${t.score.title} score added` : t.message;
  return t.actionLabel ? `${text.replace(/\.$/, "")}. ${t.actionLabel}` : text;
}

function RetainDraft({ retain }: { retain: NonNullable<Toast["retain"]> }) {
  useEffect(retain, [retain]);
  return null;
}

export function ToastProvider({
  children,
  userId,
}: {
  children: React.ReactNode;
  userId?: string;
}) {
  const [queue, setQueue] = useState<Toast[]>([]);
  const [overlays, setOverlays] = useState<string[]>([]);
  const [bottomInsets, setBottomInsets] = useState<{ id: number; px: number }[]>([]);
  const idRef = useRef(0);
  const insets = useSafeAreaInsets();
  // Leave room for the floating Feedback and Add buttons on every route.
  const bottom = Math.max(88, insets.bottom + tokens.space.lg, ...bottomInsets.map((i) => i.px));

  // A queued draft or Retry must never cross an account switch.
  const [owner, setOwner] = useState(userId);
  if (owner !== userId) {
    setOwner(userId);
    setQueue([]);
  }

  const registerBottomInset = useCallback((px: number) => {
    const id = ++idRef.current;
    setBottomInsets((prev) => [...prev, { id, px }]);
    return () => setBottomInsets((prev) => prev.filter((i) => i.id !== id));
  }, []);
  const register = useCallback((id: string) => {
    setOverlays((prev) => [...prev, id]);
    return () => setOverlays((prev) => prev.filter((i) => i !== id));
  }, []);
  const dismiss = useCallback((id: number) => {
    setQueue((prev) => currentToasts(prev.filter((t) => t.id !== id)));
  }, []);
  const value = useMemo<ToastContextValue>(
    () => ({
      registerBottomInset,
      retireStaleToasts: () => setQueue(currentToasts),
      showToast: (input) => {
        const next = { ...input, id: ++idRef.current };
        setQueue((prev) => enqueue(prev, next));
      },
    }),
    [registerBottomInset],
  );
  const presentation = usePresentation(queue, dismiss, bottom);
  const active = overlays.at(-1);
  const toast = presentation.toast;
  return (
    <ToastContext.Provider value={value}>
      <OverlayContext.Provider value={{ presentation, active, register }}>
        {children}
        {queue.map((t) => (t.retain ? <RetainDraft key={t.id} retain={t.retain} /> : null))}
        {Platform.OS === "web" ? (
          <>
            <View role="status" aria-live="polite" style={styles.srOnly}>
              {toast && toast.tone !== "danger" ? (
                <Text key={toast.id}>{announcement(toast)}</Text>
              ) : null}
            </View>
            <View role="alert" aria-live="assertive" style={styles.srOnly}>
              {toast?.tone === "danger" ? <Text key={toast.id}>{announcement(toast)}</Text> : null}
            </View>
          </>
        ) : null}
        {!active && <ToastViewport {...presentation} />}
      </OverlayContext.Provider>
    </ToastContext.Provider>
  );
}

// RN Modals cover the app. Only the topmost sheet should host the message.
export function ToastOverlay({ closing }: { closing?: boolean }) {
  const overlay = useContext(OverlayContext);
  const register = overlay?.register;
  const id = useId();
  useLayoutEffect(() => register?.(id), [register, id]);
  if (overlay?.active !== id) return null;
  return <ToastViewport {...overlay.presentation} inline={!closing} />;
}

function ToastViewport(props: Presentation & { inline?: boolean }) {
  const { keyboard, bottom } = props;
  // Inline hosts already sit inside a keyboard-avoiding sheet.
  const position = useAnimatedStyle(() => ({
    transform: [{ translateY: Math.min(0, bottom - tokens.space.lg - keyboard.value) }],
  }));
  if (!props.toast) return null;
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        styles.viewport,
        props.inline ? styles.inline : [{ position: "absolute", bottom }, position],
      ]}
    >
      <View pointerEvents="box-none" style={styles.limit}>
        <ToastRow key={props.toast.id} {...props} toast={props.toast} />
      </View>
    </Animated.View>
  );
}

const lift = Easing.bezierFn(0.16, 1, 0.3, 1);

function ToastRow({
  toast,
  more,
  dismiss,
  hold,
  elapsed,
  opacity,
  reduced,
}: Presentation & { toast: Toast }) {
  const danger = toast.tone === "danger";
  const success = toast.tone === "success";
  const score = !!toast.score;
  // In half steps each 2pt pixel still lands on a whole point. Reserve
  // the added space because scaling a view does not affect its layout.
  const { fontScale } = useWindowDimensions();
  const checkScale = Math.min(2, Math.max(1, Math.round(fontScale * 2) / 2));
  const controls = interactive(toast);
  const [focus, setFocus] = useState(false);
  const [hover, setHover] = useState(false);
  useEffect(() => {
    if (!hover && !focus) return;
    hold(toast.id);
    return () => hold(null);
  }, [hover, focus, hold, toast.id]);
  const motion = useAnimatedStyle(() => {
    const p = Math.min(1, elapsed.value / (reduced ? 90 : tokens.motion.base));
    if (reduced) return { opacity: p * opacity.value };
    const f = lift(p);
    return {
      opacity: f * opacity.value,
      transform: [
        { translateY: (score ? 11 : 6) * (1 - f) },
        { scaleX: score ? 0.88 + 0.12 * f : 1 },
        { scaleY: score ? 0.78 + 0.22 * f : 1 },
      ],
    };
  });
  const buttonProps = {
    accessibilityRole: "button",
    onFocus: () => setFocus(true),
    onBlur: () => setFocus(false),
  } as const;
  return (
    <Animated.View
      pointerEvents={controls ? "auto" : "none"}
      onPointerEnter={() => controls && setHover(true)}
      onPointerLeave={() => setHover(false)}
      style={[styles.row, controls && styles.controls, danger && styles.danger, motion]}
      testID={`toast-${toast.tone ?? "default"}`}
    >
      <View style={styles.content}>
        {score ? (
          <View style={{ margin: 12 * (checkScale - 1), transform: [{ scale: checkScale }] }}>
            {!reduced && toast.scores?.length === 1 ? (
              <ScoreCheck elapsed={elapsed} />
            ) : (
              <PixelIcon name="check" color={tokens.neon.chartreuse} />
            )}
          </View>
        ) : (
          <PixelIcon
            name={danger ? "square-alert" : (toast.icon ?? (success ? "check" : "circle-info"))}
            size={16}
            color={
              danger
                ? tokens.status.danger
                : success
                  ? tokens.neon.chartreuse
                  : tokens.text.secondary
            }
          />
        )}
        <Text style={styles.message} selectable={controls}>
          {toast.message}
        </Text>
      </View>
      {controls ? (
        <View style={styles.buttons}>
          {more > 0 ? (
            <Text variant="caption" tone="secondary">
              {more} more
            </Text>
          ) : null}
          {toast.actionLabel ? (
            <Pressable
              {...buttonProps}
              onPress={() => {
                dismiss(toast.id);
                toast.onAction?.();
              }}
              style={buttonStyle}
            >
              <Text style={styles.action}>{toast.actionLabel}</Text>
            </Pressable>
          ) : null}
          {danger ? (
            <Pressable
              {...buttonProps}
              accessibilityLabel="Copy error message"
              testID="toast-copy"
              onPress={() => void copyToClipboard(toast.message).catch(() => {})}
              style={buttonStyle}
            >
              <PixelIcon name="copy" size={16} />
            </Pressable>
          ) : null}
          <Pressable
            {...buttonProps}
            accessibilityLabel="Dismiss"
            testID="toast-dismiss"
            onPress={() => dismiss(toast.id)}
            style={buttonStyle}
          >
            <PixelIcon name="close" size={16} />
          </Pressable>
        </View>
      ) : null}
    </Animated.View>
  );
}

function buttonStyle({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) {
  return [styles.button, (pressed || hovered) && styles.hover];
}

const styles = StyleSheet.create({
  srOnly: { position: "absolute", width: 1, height: 1, overflow: "hidden", opacity: 0 },
  viewport: {
    zIndex: 2,
    left: 0,
    right: 0,
    alignItems: "center",
    paddingHorizontal: tokens.space.lg,
  },
  limit: { width: "100%", maxWidth: 480, alignItems: "center" },
  inline: { paddingBottom: tokens.space.lg },
  row: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.elevated,
    paddingLeft: 11,
    paddingRight: 15,
    minHeight: 44,
    maxWidth: "100%",
    transformOrigin: "center bottom",
  },
  content: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    flexShrink: 1,
    paddingVertical: tokens.space.sm,
  },
  message: {
    flexShrink: 1,
    ...bodyType("semibold"),
    fontSize: tokens.font.size.md,
    lineHeight: 20,
    letterSpacing: -0.2,
  },
  controls: { flexWrap: "wrap", paddingRight: tokens.space.xs, columnGap: tokens.space.sm },
  danger: { borderColor: tokens.status.danger },
  buttons: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    marginLeft: "auto",
    flexWrap: "wrap",
    maxWidth: "100%",
  },
  button: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: tokens.space.sm,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.sm,
  },
  hover: { backgroundColor: tokens.bg.raised },
  action: { ...bodyType("bold"), color: tokens.neon.pinkTint },
});
