// Ranked horizontal bars (label · bar · value) for small breakdowns such as
// "top routes". Bars are proportional to `max`; the value is
// a direct label in text tokens, the color only identifies the row's group.

import { StyleSheet, View } from "react-native";
import type { ChartLook } from "./chartLook";

interface HorizontalBarRow {
  label: string;
  value: number;
  color: string;
  /** Second figure at the end of the row, such as a share of the total. */
  detail?: string;
}

export interface HorizontalBarsProps {
  rows: HorizontalBarRow[];
  /** Full-bar value; defaults to the largest row. Share it across lists that compare. */
  max?: number;
  testID?: string;
}

export function HorizontalBars({
  look,
  rows,
  max: fullBar,
  testID,
}: HorizontalBarsProps & { look: ChartLook }) {
  const { Text, colors, radius } = look;
  const track = { borderRadius: radius.track, backgroundColor: colors.raised };
  const max = fullBar ?? rows.reduce((acc, r) => Math.max(acc, r.value), 0);
  if (rows.length === 0) {
    return (
      <Text variant="caption" tone="muted" testID={testID}>
        No data yet.
      </Text>
    );
  }
  return (
    <View style={styles.root} testID={testID}>
      {rows.map((row) => (
        <View key={row.label} style={styles.row}>
          <Text
            variant="caption"
            tone="secondary"
            numberOfLines={2}
            style={[styles.label, { width: look.rowLabelWidth }]}
          >
            {row.label}
          </Text>
          <View style={[styles.track, track]}>
            <View
              style={[
                styles.bar,
                {
                  borderRadius: radius.track,
                  backgroundColor: row.color,
                  width: `${max > 0 ? Math.max((row.value / max) * 100, 1) : 0}%`,
                },
              ]}
            />
          </View>
          <Text variant="label" style={styles.value}>
            {row.value.toLocaleString()}
          </Text>
          {row.detail ? (
            <Text variant="caption" tone="secondary" style={styles.detail}>
              {row.detail}
            </Text>
          ) : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 6 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  label: { maxWidth: 200 },
  track: { flex: 1, height: 12 },
  bar: { height: "100%" },
  value: { width: 40, textAlign: "right" },
  detail: { width: 44, textAlign: "right", fontVariant: ["tabular-nums"] },
});
