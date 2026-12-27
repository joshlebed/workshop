// The three Metrics sections that read `GET /v1/admin/analytics?client=highscore`:
//   activity   → who is active and what they do (the product's pulse)
//   activation → what a new account does in its first day, and push opt-in
//   health     → backend traffic, errors, and which app versions are in use
// One response feeds all three, so the range is owned by the dashboard and
// switching between them costs no request. The server is the gate (403 for
// non-admins); the dashboard only mounts this for `user.isAdmin`.

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type {
  AdminAnalyticsBreakdown,
  AdminAnalyticsResponse,
  AdminAnalyticsSeries,
} from "@workshop/shared";
import {
  ADMIN_ANALYTICS_RANGES,
  type AdminAnalyticsPlatform,
  type AdminAnalyticsRange,
} from "@workshop/shared/constants";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { fetchAdminAnalytics } from "../api/admin";
import { useAuth } from "../hooks/useAuth";
import {
  BarChart,
  Button,
  Card,
  Chip,
  HorizontalBars,
  StackedAreaChart,
  Text,
  tokens,
} from "../theme";
import { ActivationTable, PushFunnelTable } from "./ActivationTable";
import { type AnalyticsView, analyticsSeries, analyticsStats } from "./analyticsView";
import { HardwareCard } from "./HardwareCard";
import { ChartCard, Columns, StatRow } from "./parts";
import { useAdminRoute } from "./useAdminRoute";

const CLIENT = "highscore" as const;

// Fixed platform hues from the neon palette: pink / yellow / secondary grey
// stay distinguishable on the dark surface (and for CVD) without borrowing
// chartreuse, which is reserved for success.
const PLATFORM_COLORS: Record<AdminAnalyticsPlatform, string> = {
  ios: tokens.neon.pink,
  web: tokens.neon.yellow,
  other: tokens.text.secondary,
};

function formatGeneratedAt(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/** The shared analytics query; the dashboard's home reads the same cache entry. */
export function useAdminAnalytics(range: AdminAnalyticsRange) {
  const { token } = useAuth();
  return useQuery<AdminAnalyticsResponse>({
    queryKey: queryKeys.admin.analytics(CLIENT, range),
    queryFn: () => fetchAdminAnalytics(token, CLIENT, range),
    enabled: Boolean(token),
    staleTime: 60_000,
    // Changing the range keeps the charts on screen until the new ones
    // arrive, instead of blanking the page (and, on Activation, the picker).
    placeholderData: keepPreviousData,
  });
}

function RangeChips({
  range,
  onRange,
}: {
  range: AdminAnalyticsRange;
  onRange: (range: AdminAnalyticsRange) => void;
}) {
  return (
    <View style={styles.rangeRow} testID="admin-analytics-range">
      {ADMIN_ANALYTICS_RANGES.map((days) => (
        <Chip
          key={days}
          label={days === 365 ? "1 year" : `${days} days`}
          selected={range === days}
          onPress={() => onRange(days)}
          testID={`admin-analytics-range-${days}`}
        />
      ))}
    </View>
  );
}

export function SeriesChart({
  series,
  bucket,
}: {
  series: AdminAnalyticsSeries;
  bucket: AdminAnalyticsResponse["bucket"];
}) {
  return (
    <ChartCard title={series.label} explain={series.description} testID={`series-${series.key}`}>
      <BarChart
        points={series.points}
        bucket={bucket}
        stack={series.stack?.map((seg) => ({ ...seg, color: PLATFORM_COLORS[seg.key] }))}
        stackMode={series.stackMode}
      />
    </ChartCard>
  );
}

function BreakdownCard({ breakdown }: { breakdown: AdminAnalyticsBreakdown }) {
  return (
    <ChartCard
      title={breakdown.label}
      explain={breakdown.description}
      testID={`breakdown-${breakdown.key}`}
    >
      <HorizontalBars
        rows={breakdown.rows.map((r) => ({
          label: r.label,
          value: r.value,
          color: r.platform ? PLATFORM_COLORS[r.platform] : tokens.accent.default,
        }))}
      />
    </ChartCard>
  );
}

interface Props {
  view: AnalyticsView;
  range: AdminAnalyticsRange;
  onRange: (range: AdminAnalyticsRange) => void;
}

export function AnalyticsPanel({ view, range, onRange }: Props) {
  const { params, go } = useAdminRoute();
  const versionMode = params.mode === "share" ? "share" : "count";
  const setVersionMode = (mode: "count" | "share") => go({ mode });
  const query = useAdminAnalytics(range);
  const data = query.data;
  const breakdowns = (data?.breakdowns ?? []).map((b) => (
    <BreakdownCard key={b.key} breakdown={b} />
  ));

  return (
    <View style={styles.body} testID={`admin-analytics-${view}`}>
      {/* The cohort table is by signup week whatever the range; on Activation
          the range belongs to the push numbers under it. */}
      {view !== "activation" ? <RangeChips range={range} onRange={onRange} /> : null}

      {query.isError ? (
        <Card>
          <Text tone="danger">{errorMessage(query.error)}</Text>
          <Button
            label="Retry"
            variant="secondary"
            onPress={() => void query.refetch()}
            style={styles.gap}
          />
        </Card>
      ) : null}

      {query.isLoading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={tokens.accent.default} />
        </View>
      ) : null}

      {data ? (
        <>
          {view !== "activation" ? (
            <StatRow stats={analyticsStats(data, view)} testID="admin-analytics-stats" />
          ) : null}

          {view === "activation" && data.activation ? (
            <ActivationTable activation={data.activation} />
          ) : null}
          {view === "activation" && !data.activation && !data.pushFunnel ? (
            <Text tone="secondary">No activation numbers yet.</Text>
          ) : null}

          {view === "activation" ? (
            <View style={styles.subhead}>
              <Text variant="heading">Push permission</Text>
              <RangeChips range={range} onRange={onRange} />
            </View>
          ) : null}

          <Columns>
            {analyticsSeries(data, view).map((series) => (
              <SeriesChart key={series.key} series={series} bucket={data.bucket} />
            ))}
            {view === "health" && data.versionAdoption ? (
              <ChartCard
                key="version-adoption"
                title={data.versionAdoption.label}
                explain={data.versionAdoption.description}
                testID="version-adoption"
                action={
                  <View style={styles.rangeRow}>
                    <Chip
                      label="Users"
                      selected={versionMode === "count"}
                      onPress={() => setVersionMode("count")}
                      testID="version-adoption-mode-count"
                    />
                    <Chip
                      label="Share"
                      selected={versionMode === "share"}
                      onPress={() => setVersionMode("share")}
                      testID="version-adoption-mode-share"
                    />
                  </View>
                }
              >
                <StackedAreaChart
                  segments={data.versionAdoption.segments}
                  bucket={data.bucket}
                  mode={versionMode}
                />
              </ChartCard>
            ) : null}
            {view === "activation" && data.pushFunnel ? (
              <PushFunnelTable key="push-funnel" funnel={data.pushFunnel} />
            ) : null}
          </Columns>

          {view === "health" ? (
            <Columns>
              {data.hardware !== undefined ? (
                <HardwareCard key="hardware" hardware={data.hardware} />
              ) : null}
              {/* The model list is long: stack the shorter lists beside it. */}
              {data.hardware !== undefined ? (
                <View key="breakdowns" style={styles.stack}>
                  {breakdowns}
                </View>
              ) : (
                breakdowns
              )}
            </Columns>
          ) : null}

          <Text variant="caption" tone="muted" style={styles.footer}>
            UTC {data.bucket === "week" ? "weeks" : "days"}, computed{" "}
            {formatGeneratedAt(data.generatedAt)}
            {view === "health" && data.requestsThrough
              ? `. API requests through ${formatGeneratedAt(data.requestsThrough)}`
              : ""}
          </Text>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: tokens.space.lg },
  rangeRow: { flexDirection: "row", gap: tokens.space.sm, flexWrap: "wrap" },
  loading: { paddingVertical: tokens.space.xl, alignItems: "center" },
  gap: { marginTop: tokens.space.sm },
  subhead: { gap: tokens.space.md, marginTop: tokens.space.md },
  stack: { gap: tokens.space.md },
  footer: { marginTop: tokens.space.sm },
});
