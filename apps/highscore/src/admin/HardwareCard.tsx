// Which iPhones and iPads HighScore accounts use: every model, then the
// accounts that named none. `?models=latest` keeps the view across a refresh.

import type { AdminAnalyticsHardware } from "@workshop/shared";
import { Platform, StyleSheet, View } from "react-native";
import { Chip, HorizontalBars, Text, tokens } from "../theme";
import { type HardwareView, hardwareCoverage, hardwareNote, hardwareRows } from "./hardware";
import { ChartCard } from "./parts";
import { useAdminRoute } from "./useAdminRoute";

const VIEWS: { view: HardwareView; label: string }[] = [
  { view: "all", label: "All used" },
  { view: "latest", label: "Latest only" },
];

export function HardwareCard({ hardware }: { hardware: AdminAnalyticsHardware | null }) {
  const { params, go } = useAdminRoute();
  const view: HardwareView = params.models === "latest" ? "latest" : "all";
  if (!hardware) {
    return (
      <ChartCard title="iPhone and iPad models" testID="hardware">
        <Text variant="caption" tone="muted">
          No device data in this range yet. It updates every six hours.
        </Text>
      </ChartCard>
    );
  }
  const { models, unreported } = hardwareRows(hardware, view);
  // One scale for both lists, so their bars compare.
  const max = Math.max(...[...models, ...unreported].map((r) => r.value));
  return (
    <ChartCard
      title={hardware.label}
      explain={hardware.description}
      testID="hardware"
      action={
        <View style={styles.chips}>
          {VIEWS.map((v) => (
            <Chip
              key={v.view}
              label={v.label}
              selected={view === v.view}
              onPress={() => go({ models: v.view === "latest" ? "latest" : undefined })}
              testID={`hardware-view-${v.view}`}
              {...(Platform.OS === "web" ? { "aria-pressed": view === v.view } : {})}
            />
          ))}
        </View>
      }
    >
      <View style={styles.intro}>
        <Text variant="caption" tone="secondary" testID="hardware-coverage">
          {hardwareCoverage(hardware)}
        </Text>
        <Text variant="caption" tone="secondary" aria-live="polite" testID="hardware-note">
          {hardwareNote(hardware, view)}
        </Text>
      </View>
      <View style={styles.list}>
        <ListHead title="Model" total={hardware.accounts} />
        <HorizontalBars
          rows={models.map((r) => ({ ...r, color: tokens.accent.default }))}
          max={max}
          testID="hardware-models"
        />
      </View>
      {unreported.length > 0 ? (
        <View style={styles.list}>
          <ListHead title="No model reported" total={hardware.accounts} />
          <HorizontalBars
            rows={unreported.map((r) => ({ ...r, color: tokens.text.secondary }))}
            max={max}
            testID="hardware-unreported"
          />
        </View>
      ) : null}
    </ChartCard>
  );
}

function ListHead({ title, total }: { title: string; total: number }) {
  return (
    <View style={styles.head}>
      <Text variant="caption" tone="muted" style={styles.headTitle}>
        {title}
      </Text>
      <Text variant="caption" tone="muted">
        Accounts, % of {total.toLocaleString("en-US")}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: tokens.space.sm },
  intro: { gap: tokens.space.xs },
  list: { gap: tokens.space.sm },
  head: {
    flexDirection: "row",
    gap: tokens.space.sm,
    borderBottomWidth: 1,
    borderBottomColor: tokens.border.default,
    paddingBottom: tokens.space.xs,
  },
  headTitle: { flex: 1 },
});
