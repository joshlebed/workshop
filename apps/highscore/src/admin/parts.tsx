// Small pieces every admin section is built from, so the dashboard reads as
// one tool: the width the content really has (a section must not size itself
// from the window, the sidebar takes part of it), a row of headline numbers,
// a chart frame, and a fold for the "how this is counted" prose that used to
// sit under every chart.

import { Children, createContext, type ReactNode, useContext, useState } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View, type ViewStyle } from "react-native";
import { bodyType, Card, PixelIcon, Text, tokens } from "../theme";

/** Width of the dashboard's content column in px (the window, minus the sidebar and gutters). */
const ContentWidthContext = createContext<number | null>(null);

export function AdminContentWidth({ width, children }: { width: number; children: ReactNode }) {
  return <ContentWidthContext.Provider value={width}>{children}</ContentWidthContext.Provider>;
}

/**
 * The width a section can lay out in. Sections choose their columns from this,
 * never from the window: beside the sidebar a 1000px window leaves ~750px.
 */
export function useAdminContentWidth(): number {
  const measured = useContext(ContentWidthContext);
  const { width } = useWindowDimensions();
  return measured ?? width;
}

export interface AdminStat {
  key: string;
  label: string;
  value: number | string;
  /** `danger` for a count that should be zero and is not. */
  tone?: "primary" | "danger";
}

/**
 * Headline numbers in one unboxed row: a figure with its label under it.
 * Wrap when the labels would be narrower than a short word.
 */
export function StatRow({ stats, testID }: { stats: AdminStat[]; testID?: string }) {
  const width = useAdminContentWidth();
  const grid = width < 560 && stats.length > 3;
  return (
    <View style={styles.statRow} testID={testID}>
      {stats.map((stat) => (
        <View
          key={stat.key}
          style={[
            styles.stat,
            grid
              ? width < 330 || stats.length === 4
                ? styles.statPair
                : styles.statGrid
              : styles.statFlex,
          ]}
          testID={`stat-${stat.key}`}
        >
          <Text style={styles.statValue} tone={stat.tone ?? "primary"} numberOfLines={1}>
            {typeof stat.value === "number" ? stat.value.toLocaleString() : stat.value}
          </Text>
          <Text variant="caption" tone="muted">
            {stat.label}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** A closed-by-default line that opens the prose explaining a number. */
export function Explainer({
  label = "How it's counted",
  text,
  testID,
}: {
  label?: string;
  text: string;
  testID?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.explainer}>
      <Pressable
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        hitSlop={8}
        style={styles.explainerToggle}
        testID={testID}
      >
        <Text variant="caption" tone="muted">
          {label}
        </Text>
        <PixelIcon
          name={open ? "chevron-up" : "chevron-down"}
          size={16}
          color={tokens.text.secondary}
        />
      </Pressable>
      {open ? (
        <Text variant="caption" tone="secondary" style={styles.prose}>
          {text}
        </Text>
      ) : null}
    </View>
  );
}

/** One chart or table: a title, an optional control on the right, the plot, its explainer. */
export function ChartCard({
  title,
  action,
  explain,
  children,
  style,
  testID,
}: {
  title: string;
  action?: ReactNode;
  explain?: string;
  children: ReactNode;
  style?: ViewStyle;
  testID?: string;
}) {
  return (
    <Card style={[styles.chartCard, style]} testID={testID}>
      <View style={styles.chartHead}>
        <Text variant="label" style={styles.chartTitle}>
          {title}
        </Text>
        {action}
      </View>
      {children}
      {explain ? <Explainer text={explain} /> : null}
    </Card>
  );
}

/**
 * Lays children out in equal columns, as many as fit at `minColumn` px each
 * (up to `max`). One column on a phone, two or three on a desktop.
 */
export function Columns({
  children,
  minColumn = 400,
  max = 2,
}: {
  children: ReactNode;
  minColumn?: number;
  max?: number;
}) {
  const width = useAdminContentWidth();
  const gap = tokens.space.md;
  const count = Math.max(1, Math.min(max, Math.floor((width + gap) / (minColumn + gap))));
  // Flattens mapped lists and drops the nulls of conditional children.
  const items = Children.toArray(children);
  if (count === 1) return <View style={styles.stack}>{items}</View>;
  const rows: ReactNode[][] = [];
  for (let i = 0; i < items.length; i += count) rows.push(items.slice(i, i + count));
  return (
    <View style={styles.stack}>
      {rows.map((row, r) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional and never reorder
        <View key={r} style={styles.columnsRow}>
          {row.map((child, c) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: cells are positional and never reorder
            <View key={c} style={styles.column}>
              {child}
            </View>
          ))}
          {/* Keep a short last row on the grid instead of stretching it. */}
          {Array.from({ length: count - row.length }, (_, c) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: spacers are interchangeable
            <View key={`pad-${c}`} style={styles.column} />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  statRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: tokens.space.lg,
    rowGap: tokens.space.md,
  },
  stat: { minWidth: 0, gap: 2 },
  // Share the row, but never spread two numbers across a desktop.
  statFlex: { flexGrow: 1, flexShrink: 1, flexBasis: 0, maxWidth: 220 },
  statPair: { width: "46%" },
  statGrid: { width: "29%" },
  statValue: {
    ...bodyType("semibold"),
    fontSize: tokens.font.size.xxl,
    lineHeight: 34,
  },
  explainer: { gap: tokens.space.xs, alignItems: "flex-start" },
  explainerToggle: { flexDirection: "row", alignItems: "center", gap: 2 },
  prose: { maxWidth: 640 },
  chartCard: { gap: tokens.space.md },
  chartHead: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: tokens.space.sm,
  },
  chartTitle: { flexShrink: 1 },
  stack: { gap: tokens.space.md },
  columnsRow: { flexDirection: "row", gap: tokens.space.md, alignItems: "flex-start" },
  column: { flex: 1, minWidth: 0 },
});
