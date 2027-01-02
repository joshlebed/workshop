// Web pull-to-refresh wrapper.
//
// `react-native-web`'s `RefreshControl` is a no-op stub (the source returns a
// bare <View>), and iOS Safari's native PTR only fires on the root document
// — which we explicitly lock at `overflow:hidden` in `app/+html.tsx` so the
// inner FlatList can own the scroll. That leaves PTR up to us on web.
//
// Implementation: wrap the FlatList in a positioned host View; clone the
// child to inject an `onScroll` so we always know the inner scrollTop;
// attach touch listeners on the host; when a touch starts at scrollTop === 0
// and the user drags down, render an `ActivityIndicator` translated +
// rotated by the pull distance. Releasing past the threshold calls
// `onRefresh`; until the promise it returns settles the spinner pins to its
// "refreshing" position. Same API shape as `PullToRefresh.tsx` so callers
// share a single import.

import {
  cloneElement,
  isValidElement,
  type ReactElement,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Animated,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  StyleSheet,
  View,
} from "react-native";
import type { PullToRefreshLook, PullToRefreshProps } from "./pullToRefreshLook";

const PULL_THRESHOLD = 70;
const MAX_PULL = 120;
const RESIST = 0.55;
const SPINNER_REST_Y = -36;
const SPINNER_REFRESH_Y = 12;

export function PullToRefresh({
  look,
  onRefresh,
  children,
}: PullToRefreshProps & { look: PullToRefreshLook }) {
  const { easing, pin, settle, cancel } = look.webMotion;
  const [refreshing, setRefreshing] = useState(false);
  const refresh = () => {
    setRefreshing(true);
    void onRefresh().finally(() => setRefreshing(false));
  };
  const scrollTopRef = useRef(0);
  const startYRef = useRef<number | null>(null);
  const pullRef = useRef(0);
  const triggeredRef = useRef(false);
  const translateY = useRef(new Animated.Value(SPINNER_REST_Y)).current;
  const rotate = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const [, force] = useState(0);

  // Keep the spinner pinned while a refresh is in flight, and put it away when
  // the refresh resolves.
  useEffect(() => {
    const { move, fade } = refreshing ? pin : settle;
    Animated.parallel([
      Animated.timing(translateY, {
        toValue: refreshing ? SPINNER_REFRESH_Y : SPINNER_REST_Y,
        duration: move,
        easing,
        useNativeDriver: true,
      }),
      Animated.timing(opacity, {
        toValue: refreshing ? 1 : 0,
        duration: fade,
        easing,
        useNativeDriver: true,
      }),
    ]).start();
    if (!refreshing) {
      pullRef.current = 0;
      triggeredRef.current = false;
    }
  }, [refreshing, translateY, opacity, pin, settle, easing]);

  const onTouchStart = (event: { nativeEvent: { touches: ReadonlyArray<{ pageY: number }> } }) => {
    if (refreshing) return;
    if (scrollTopRef.current > 0) return;
    const t = event.nativeEvent.touches[0];
    if (!t) return;
    startYRef.current = t.pageY;
    pullRef.current = 0;
    triggeredRef.current = false;
  };

  const onTouchMove = (event: { nativeEvent: { touches: ReadonlyArray<{ pageY: number }> } }) => {
    if (startYRef.current == null) return;
    const t = event.nativeEvent.touches[0];
    if (!t) return;
    const dy = t.pageY - startYRef.current;
    if (dy <= 0) {
      // User is dragging upward — cancel the pull so a normal scroll resumes.
      if (pullRef.current !== 0) {
        pullRef.current = 0;
        translateY.setValue(SPINNER_REST_Y);
        rotate.setValue(0);
        opacity.setValue(0);
        force((n) => n + 1);
      }
      return;
    }
    // Rubber-band the pull so dragging feels heavier as you approach max.
    const resisted = Math.min(dy * RESIST, MAX_PULL);
    pullRef.current = resisted;
    const progress = resisted / PULL_THRESHOLD;
    translateY.setValue(SPINNER_REST_Y + resisted);
    rotate.setValue(progress);
    opacity.setValue(Math.min(progress, 1));
  };

  const onTouchEnd = () => {
    if (startYRef.current == null) return;
    const released = pullRef.current;
    startYRef.current = null;
    if (released >= PULL_THRESHOLD && !refreshing && !triggeredRef.current) {
      triggeredRef.current = true;
      // The effect above pins the spinner as soon as `refreshing` is set.
      refresh();
      return;
    }
    // Didn't reach the threshold — snap back.
    const back = { toValue: 0, duration: cancel.move, easing, useNativeDriver: true };
    Animated.parallel([
      Animated.timing(translateY, { ...back, toValue: SPINNER_REST_Y }),
      Animated.timing(rotate, back),
      Animated.timing(opacity, { ...back, duration: cancel.fade }),
    ]).start(() => {
      pullRef.current = 0;
    });
  };

  // Spinner rotates 0 → 360deg as the user pulls from 0 → threshold.
  const spinnerRotate = rotate.interpolate({
    inputRange: [0, 1.5],
    outputRange: ["0deg", "540deg"],
    extrapolate: "clamp",
  });

  if (!isValidElement(children)) return children;

  // Inject scrollTop tracking + always-bounce-equivalent on the inner list.
  // We chain through any caller-provided onScroll so list-specific behavior
  // (infinite-scroll, etc.) isn't lost.
  type ChildProps = {
    onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
    contentContainerStyle?: unknown;
    scrollEventThrottle?: number;
    alwaysBounceVertical?: boolean;
    overScrollMode?: "always" | "auto" | "never";
  };
  const childProps = (children as ReactElement<ChildProps>).props;
  const callerOnScroll = childProps.onScroll;
  const callerContentStyle = childProps.contentContainerStyle;

  const childWithScroll = cloneElement(children as ReactElement<ChildProps>, {
    onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollTopRef.current = e.nativeEvent.contentOffset.y;
      callerOnScroll?.(e);
    },
    scrollEventThrottle: 16,
    alwaysBounceVertical: true,
    overScrollMode: "always",
    contentContainerStyle: [
      // Ensure content is at least viewport-tall so a touch-pull at the
      // top always has a chance to fire even when the list has one row.
      styles.minScrollHeight,
      callerContentStyle as object | undefined,
    ],
  });

  return (
    <View
      style={styles.host}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchEnd}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          styles.spinner,
          {
            opacity,
            transform: [{ translateY }, { rotate: spinnerRotate }],
          },
        ]}
      >
        {/* Hidden from assistive tech until it means something. */}
        <ActivityIndicator
          color={look.spinner}
          accessibilityLabel="Refreshing"
          aria-hidden={!refreshing}
        />
      </Animated.View>
      {childWithScroll}
    </View>
  );
}

const styles = StyleSheet.create({
  host: { flex: 1, position: "relative" },
  spinner: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1,
  },
  minScrollHeight: {
    // RN-Web doesn't render a bounce, so without this the touch-pull is
    // impossible when content < viewport. The +1 forces the scroll
    // container to be scrollable (even by a single pixel) so scrollTop=0
    // is a real anchor instead of an undefined state.
    minHeight: "100%" as unknown as number,
  },
});
