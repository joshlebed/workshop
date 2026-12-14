import { StyleSheet, View } from "react-native";
import Animated, { type SharedValue, useAnimatedStyle } from "react-native-reanimated";
import { tokens } from "./tokens";

// The same eight 2px squares as PixelIcon's 24px check, revealed in pairs.
// All pixels read one UI-thread clock, including during a sheet handoff.
type Clock = { elapsed: SharedValue<number> };

function Stroke({
  elapsed,
  start,
  x,
  y,
  down,
}: Clock & {
  start: number;
  x: number;
  y: number;
  down?: boolean;
}) {
  const color = useAnimatedStyle(() => ({
    opacity: elapsed.value >= start ? 1 : 0,
    backgroundColor: elapsed.value < start + 44 ? tokens.text.primary : tokens.neon.chartreuse,
  }));
  return (
    <>
      <Animated.View style={[styles.pixel, { left: x, top: y }, color]} />
      <Animated.View style={[styles.pixel, { left: x + 2, top: y + (down ? 2 : -2) }, color]} />
    </>
  );
}

function Fleck({
  elapsed,
  start,
  x,
  y,
  dx,
  dy,
}: Clock & {
  start: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
}) {
  const dust = useAnimatedStyle(() => {
    const t = elapsed.value - start;
    const step = t < 46 ? 0 : t < 86 ? 1 : 2;
    return {
      opacity: t >= 10 && t < 127 ? 1 : 0,
      transform: [{ translateX: dx * step }, { translateY: dy * step }],
    };
  });
  return <Animated.View style={[styles.pixel, { left: x, top: y }, dust]} />;
}

export function ScoreCheck({ elapsed }: Clock) {
  const shine = useAnimatedStyle(() => {
    const t = elapsed.value;
    return {
      opacity: t >= 158 && t < 304 ? 1 : 0,
      transform: [
        { translateX: t < 192 ? 0 : t < 222 ? 1 : t < 261 ? 2 : 3 },
        { translateY: t < 192 ? 0 : t < 222 ? -2 : t < 261 ? -4 : t < 284 ? -5 : -6 },
        { scale: t < 192 ? 0.35 : t < 222 ? 0.7 : t < 261 ? 1 : t < 284 ? 0.65 : 0.35 },
      ],
    };
  });
  return (
    <View
      style={{ width: 24, height: 24 }}
      accessibilityElementsHidden
      importantForAccessibility="no"
    >
      <Stroke elapsed={elapsed} start={44} x={4} y={12} down />
      <Stroke elapsed={elapsed} start={82} x={8} y={16} />
      <Stroke elapsed={elapsed} start={116} x={12} y={12} />
      <Stroke elapsed={elapsed} start={148} x={16} y={8} />
      <Animated.View style={[styles.shine, shine]}>
        <View style={[styles.pixel, { left: 4, height: 10 }]} />
        <View style={[styles.pixel, { top: 4, width: 10 }]} />
      </Animated.View>
      <Fleck elapsed={elapsed} start={160} x={13} y={1} dx={-1} dy={-2} />
      <Fleck elapsed={elapsed} start={179} x={23} y={9} dx={2} dy={-1} />
    </View>
  );
}

const styles = StyleSheet.create({
  pixel: { position: "absolute", width: 2, height: 2, backgroundColor: tokens.neon.chartreuse },
  shine: { position: "absolute", width: 10, height: 10, left: 16, top: -1 },
});
