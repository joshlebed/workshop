// The dashboard's home. It answers, in order: is anything waiting for me
// (open threads where the player wrote last, server errors), how is today going (four numbers and
// the two charts that matter most), and where is everything else (the menu,
// on a phone; a wide screen has the sidebar). It reads the same two queries
// as Activity and Feedback, so it costs those sections nothing.

import { errorMessage } from "@workshop/api-client/api";
import type { Report } from "@workshop/shared/feedbackDesk";
import { formatRelative } from "@workshop/ui";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { ProfileName } from "../components/ProfileName";
import { Button, PixelIcon, Text, tokens } from "../theme";
import { AdminNav, type AdminNavBadges } from "./AdminNav";
import { SeriesChart, useAdminAnalytics } from "./AnalyticsPanel";
import { ERRORS_STAT, statValue } from "./analyticsView";
import { useInbox } from "./feedbackQuery";
import { type AdminStat, Columns, StatRow, useAdminContentWidth } from "./parts";
import type { AdminSection } from "./sections";
import { type AttentionItem, attentionItems } from "./today";

const RANGE = 30;
/** Content width from which the waiting list moves to a rail beside the charts. */
const RAIL_FROM = 1040;
const RAIL_WIDTH = 360;
const PREVIEW_ROWS = 3;

// Short labels: four of these share a phone's width.
const PULSE: { key: string; label: string }[] = [
  { key: "active_today", label: "Active today" },
  { key: "active_7d", label: "Active, 7 days" },
  { key: "active_30d", label: "Active, 30 days" },
  { key: "scores_7d", label: "Scores, 7 days" },
];
const PULSE_CHARTS = ["dau", "scores"];

interface Props {
  onNavigate: (section: AdminSection) => void;
  onNewFeedback: (id?: string) => void;
  /** A phone has no sidebar, so home carries the menu. */
  showMenu: boolean;
  badges: AdminNavBadges;
}

export function TodayPanel({ onNavigate, onNewFeedback, showMenu, badges }: Props) {
  const width = useAdminContentWidth();
  const rail = width >= RAIL_FROM;
  const analytics = useAdminAnalytics(RANGE);
  const feedback = useInbox("players");

  const firstPage = feedback.data?.pages[0];
  const newCount = firstPage?.counts.playerLast ?? null;
  const waiting = attentionItems({
    newFeedback: newCount,
    serverErrors: statValue(analytics.data, ERRORS_STAT),
  });
  const settled = !analytics.isLoading && !feedback.isPending;

  const stats: AdminStat[] = PULSE.flatMap((p) => {
    const value = statValue(analytics.data, p.key);
    return value === null ? [] : [{ ...p, value }];
  });
  const charts = (analytics.data?.series ?? []).filter((s) => PULSE_CHARTS.includes(s.key));

  const attention = (
    <View style={styles.block} testID="admin-today-waiting">
      <Text variant="heading">Waiting for you</Text>
      {waiting.length > 0 ? (
        <View>
          {waiting.map((item) => (
            <AttentionRow
              key={item.key}
              item={item}
              onPress={
                item.key === "feedback" ? () => onNewFeedback() : () => onNavigate(item.section)
              }
            />
          ))}
        </View>
      ) : settled && !analytics.isError && !feedback.isError ? (
        <Text tone="secondary" testID="admin-today-clear">
          No players waiting for a reply. No server errors in the last 24 hours.
        </Text>
      ) : !settled ? (
        <ActivityIndicator color={tokens.accent.default} style={styles.spinner} />
      ) : null}
      {analytics.isError || feedback.isError ? (
        <View style={styles.errorRow}>
          <Text variant="caption" tone="danger" style={styles.flex}>
            {errorMessage(analytics.error ?? feedback.error, "Couldn't load the dashboard.")}
          </Text>
          <Button
            label="Retry"
            variant="secondary"
            onPress={() => {
              if (analytics.isError) void analytics.refetch();
              if (feedback.isError) void feedback.refetch();
            }}
          />
        </View>
      ) : null}
    </View>
  );

  const preview =
    firstPage && firstPage.items.length > 0 ? (
      <View style={styles.block} testID="admin-today-feedback">
        <Text variant="heading">Player last</Text>
        <View>
          {firstPage.items.slice(0, PREVIEW_ROWS).map((item) => (
            <FeedbackPreviewRow key={item.id} item={item} onPress={() => onNewFeedback(item.id)} />
          ))}
        </View>
        {newCount !== null && newCount > PREVIEW_ROWS ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => onNewFeedback()}
            hitSlop={8}
            style={styles.more}
          >
            <Text variant="label" tone="link">
              See all {newCount}
            </Text>
          </Pressable>
        ) : null}
      </View>
    ) : null;

  const pulse = (
    <View style={styles.block} testID="admin-today-pulse">
      {stats.length > 0 ? <StatRow stats={stats} testID="admin-today-stats" /> : null}
    </View>
  );
  const chartGrid =
    analytics.data && charts.length > 0 ? (
      <Columns minColumn={340}>
        {charts.map((series) => (
          <SeriesChart key={series.key} series={series} bucket={analytics.data.bucket} />
        ))}
      </Columns>
    ) : null;

  if (rail) {
    return (
      <View style={styles.railLayout} testID="admin-today">
        <View style={styles.main}>
          {pulse}
          {chartGrid}
        </View>
        <View style={styles.rail}>
          {attention}
          {preview}
        </View>
      </View>
    );
  }
  return (
    <View style={styles.stack} testID="admin-today">
      {attention}
      {pulse}
      {showMenu ? (
        <AdminNav variant="menu" current="today" onNavigate={onNavigate} badges={badges} />
      ) : null}
      {chartGrid}
      {preview}
    </View>
  );
}

function AttentionRow({ item, onPress }: { item: AttentionItem; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
      testID={`admin-today-waiting-${item.key}`}
    >
      <Text variant="heading" tone={item.tone} style={styles.count}>
        {item.count.toLocaleString()}
      </Text>
      <Text style={styles.flex}>{item.text}</Text>
      <PixelIcon name="chevron-right" size={16} color={tokens.text.secondary} />
    </Pressable>
  );
}

// The sender's name opens their profile; the rest of the row opens the
// Feedback tab. Two siblings, not one button holding another (nested
// `<button>`s on web).
function FeedbackPreviewRow({ item, onPress }: { item: Report; onPress: () => void }) {
  const sender = item.user.displayName?.trim() || item.user.email || "Someone";
  return (
    <View style={styles.previewRow} testID="admin-today-feedback-row">
      <View style={styles.previewHead}>
        <ProfileName
          userId={item.user.id}
          variant="label"
          tone="link"
          testID="admin-today-feedback-sender"
        >
          {sender}
        </ProfileName>
        <View style={styles.flex} />
        <Text variant="caption" tone="muted">
          {formatRelative(item.activity)}
        </Text>
      </View>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityHint="Opens Feedback"
        style={({ pressed }) => (pressed ? styles.pressed : null)}
        testID="admin-today-feedback-open"
      >
        {/* Written by an app user: rendered as text only. */}
        <Text numberOfLines={item.lastBody ? 1 : 2}>{item.body}</Text>
        {item.lastBody && (
          <Text tone="secondary" numberOfLines={1}>
            {item.lastBody}
          </Text>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: tokens.space.xl },
  railLayout: { flexDirection: "row", alignItems: "flex-start", gap: tokens.space.xxl },
  main: { flex: 1, minWidth: 0, gap: tokens.space.xl },
  rail: { width: RAIL_WIDTH, gap: tokens.space.xl },
  block: { gap: tokens.space.sm },
  spinner: { alignSelf: "flex-start", paddingVertical: tokens.space.sm },
  // Ruled, not boxed, like the menu rows under it.
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    minHeight: 52,
    borderBottomWidth: 1,
    borderBottomColor: tokens.border.subtle,
  },
  count: { minWidth: 28 },
  previewRow: {
    gap: tokens.space.xs,
    paddingVertical: tokens.space.md,
    borderBottomWidth: 1,
    borderBottomColor: tokens.border.subtle,
  },
  previewHead: { flexDirection: "row", alignItems: "center", gap: tokens.space.md },
  errorRow: { flexDirection: "row", alignItems: "center", gap: tokens.space.sm },
  more: { alignSelf: "flex-start", paddingVertical: tokens.space.xs },
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.7 },
});
