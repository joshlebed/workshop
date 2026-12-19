import type { ReactNode } from "react";
import { ScrollView, StyleSheet, useWindowDimensions, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { tokens } from "./tokens";

// Use the space inside the root safe area. Split View, rotation and browser
// resizing can all change it without changing the device or remounting a route.
export function useScreenLayout() {
  const { width, fontScale } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  const available = width - left - right;
  // Two ~340pt columns plus gutters. Leave extra room for larger text.
  return { wide: available >= 740 * Math.max(1, fontScale), compact: available < 480 };
}

export const homeLayout = {
  horizontalInset: tokens.space.lg,
  contentTopGap: tokens.space.xs,
  bottomInset: tokens.space.xxl * 2,
} as const;

interface ScreenProps {
  wide?: boolean;
  children: ReactNode;
  style?: ViewStyle;
  testID?: string;
}

/**
 * A header icon button's box: 44px wide when there's room, squeezing to the
 * icon (`minWidth`) on narrow screens before the icon row wraps under the
 * wordmark. Spread into every control in `HomeHeader`'s `right`.
 */
export const homeHeaderIcon = {
  flexBasis: 44,
  flexShrink: 1,
  minWidth: 28,
  height: 44,
  alignItems: "center",
  justifyContent: "center",
} as const;

/** Keep the same children mounted when the window changes, including focused inputs. */
export function Columns({
  wide,
  first,
  children,
  gap = tokens.space.xl,
}: {
  wide: boolean;
  first: ReactNode;
  children: ReactNode;
  gap?: number;
}) {
  // Keep the same axis across resizes. When switching column to row, Yoga
  // can reuse the old content heights as widths, clipping a focused form.
  const pane = [styles.columnItem, { gap }];
  return (
    <View style={[styles.columns, { flexWrap: wide ? "nowrap" : "wrap", rowGap: gap }]}>
      <View style={pane}>{first}</View>
      <View style={pane}>{children}</View>
    </View>
  );
}

/** Independently scroll the date controls and the ordered results. */
export function ScoreLayout({ sidebar, children }: { sidebar?: ReactNode; children: ReactNode }) {
  return (
    <View style={styles.scoreLayout}>
      {sidebar ? (
        <ScrollView
          style={styles.sidebar}
          contentContainerStyle={styles.sidebarContent}
          keyboardShouldPersistTaps="handled"
        >
          {sidebar}
        </ScrollView>
      ) : null}
      <View style={styles.pane}>{children}</View>
    </View>
  );
}

interface HomeHeaderProps {
  left?: ReactNode;
  right?: ReactNode;
  /**
   * The icon row's narrowest width (sum of its controls' `minWidth`s). Below
   * this, the row drops onto its own line instead of overlapping the wordmark.
   */
  rightMinWidth?: number;
  testID?: string;
}

/** Keep single columns readable and allow paired content more room. */
export function Screen({ children, style, testID, wide }: ScreenProps) {
  return (
    <View style={[styles.screen, style]} testID={testID}>
      <View style={[styles.column, wide && styles.wide]}>{children}</View>
    </View>
  );
}

// Wordmark on the left at its natural width; the icon row takes the rest,
// its buttons squeezing toward their icons as space runs out, and wraps to a
// second line (right-aligned) once even the squeezed row doesn't fit.
export function HomeHeader({ left, right, rightMinWidth = 0, testID }: HomeHeaderProps) {
  return (
    <View style={styles.homeHeader} testID={testID}>
      <View style={styles.homeHeaderLeft}>{left}</View>
      {right ? (
        <View style={[styles.homeHeaderRight, { minWidth: rightMinWidth }]}>{right}</View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: tokens.bg.canvas,
    alignItems: "center",
  },
  column: {
    flex: 1,
    width: "100%",
    maxWidth: 680,
  },
  scoreLayout: { flex: 1, minHeight: 0, flexDirection: "row" },
  sidebar: {
    // Reserve the bottom corner for Feedback even in short windows.
    marginBottom: tokens.space.xxl * 3,
    width: "30%",
    maxWidth: 300,
    flexGrow: 0,
    borderRightWidth: 1,
    borderColor: tokens.border.default,
  },
  sidebarContent: {
    paddingHorizontal: tokens.space.lg,
    paddingTop: tokens.space.md,
    paddingBottom: tokens.space.md,
  },
  columns: { flexDirection: "row", alignItems: "flex-start", columnGap: tokens.space.xxl },
  columnItem: { width: "100%", minWidth: 0, flexShrink: 1 },
  pane: { flex: 1, minWidth: 0 },
  wide: { maxWidth: 1080 },
  homeHeader: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: tokens.space.md,
    rowGap: tokens.space.xs,
    paddingHorizontal: homeLayout.horizontalInset,
    paddingTop: tokens.space.sm,
    paddingBottom: tokens.space.md,
  },
  homeHeaderLeft: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
  },
  homeHeaderRight: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
  },
});
