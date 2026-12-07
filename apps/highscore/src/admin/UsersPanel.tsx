// The Users section: the friend graph in three designs plus a sortable list,
// with a shared find-a-user box and a detail panel (beside the canvas on a
// wide screen, in a sheet on a phone). View and selected user live in the URL
// (`/admin?tab=users&view=tree&user=<id>`) so a refresh or a shared link
// lands on them.

import { useQuery } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type { AdminGraphNode, AdminGraphResponse } from "@workshop/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fetchAdminGraph } from "../api/admin";
import { useAuth } from "../hooks/useAuth";
import { Button, Card, Sheet, Text, tokens } from "../theme";
import { ClusterGraphView } from "./graph/ClusterGraphView";
import { ForceGraphView } from "./graph/ForceGraphView";
import { type GraphPalette, inferInviteTree } from "./graph/model";
import { TreeGraphView } from "./graph/TreeGraphView";
import { UserDetailPanel } from "./graph/UserDetailPanel";
import { UserSearch } from "./graph/UserSearch";
import { UsersTable } from "./graph/UsersTable";
import { Explainer, useAdminContentWidth } from "./parts";

type UsersView = "force" | "clusters" | "tree" | "list";

// `nativeHint` describes the iOS canvases, which pan/pinch/tap instead of
// drag-nodes/scroll/hover and draw the invite tree without arrowheads.
const VIEWS: { key: UsersView; label: string; hint: string; nativeHint: string }[] = [
  {
    key: "force",
    label: "Growth",
    hint: "Drag the timeline or press ▶ to replay sign-ups and friendships. Colour = join month or activity; size = scores. Drag nodes, scroll to zoom.",
    nativeHint:
      "Drag the timeline or press ▶ to replay sign-ups and friendships. Colour = join month or activity; size = scores. Drag to pan, pinch to zoom, tap a user for details.",
  },
  {
    key: "clusters",
    label: "Groups",
    hint: "Friend groups found by community detection, each named after its best-connected member. Hover to light up a neighbourhood; size = friends.",
    nativeHint:
      "Friend groups found by community detection, each named after its best-connected member. Tap a user to light up their neighbourhood; size = friends. Drag to pan, pinch to zoom.",
  },
  {
    key: "tree",
    label: "Invite tree",
    hint: "Who brought whom: a user's parent is the older account in their earliest friendship. Seeds in the middle, arrows point to newcomers.",
    nativeHint:
      "Who brought whom: a user's parent is the older account in their earliest friendship. Seeds in the middle, newcomers on the outer rings; tap a user to light their lineage.",
  },
  {
    key: "list",
    label: "List",
    hint: "Every user as a row. Click a column to sort; the dot is activity (green this week, amber this month, grey dormant).",
    nativeHint:
      "Every user as a row. Tap a column to sort; the dot is activity (green this week, amber this month, grey dormant).",
  },
];

// Ordinal hues for cohorts / communities / generations, drawn from the neon
// palette so the graph reads as HighScore; ordered to keep neighbours apart.
const SERIES = [
  tokens.neon.pink,
  tokens.neon.chartreuse,
  tokens.neon.yellow,
  tokens.status.warning,
  tokens.text.secondary,
  tokens.status.danger,
  tokens.neon.pinkTint,
  tokens.text.primary,
];

/** Content width from which the detail panel sits beside the canvas. */
const SIDE_PANEL_FROM = 860;
const PANEL_WIDTH = 340;

function isUsersView(v: unknown): v is UsersView {
  return v === "force" || v === "clusters" || v === "tree" || v === "list";
}

interface Props {
  /**
   * Height of the dashboard's body. On native this section does not scroll
   * (the canvas owns pan and pinch), so the canvas fills what is left of it.
   */
  bodyHeight: number;
  /** "Impersonate" in the detail panel: hand the user to that section. */
  onImpersonate: (node: AdminGraphNode) => void;
}

export function UsersPanel({ bodyHeight, onImpersonate }: Props) {
  const { token } = useAuth();
  const router = useRouter();
  const params = useLocalSearchParams<{ view?: string; user?: string }>();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const sidePanel = useAdminContentWidth() >= SIDE_PANEL_FROM;
  const native = Platform.OS !== "web";

  const view: UsersView = isUsersView(params.view) ? params.view : "force";
  const setView = (next: UsersView) => router.setParams({ view: next });

  const [selectedId, setSelectedId] = useState<string | null>(
    typeof params.user === "string" ? params.user : null,
  );
  const [focus, setFocus] = useState<{ id: string; nonce: number } | null>(null);
  const [search, setSearch] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [canvasTop, setCanvasTop] = useState(0);

  const graphQuery = useQuery<AdminGraphResponse>({
    queryKey: queryKeys.admin.graph,
    queryFn: () => fetchAdminGraph(token),
    enabled: Boolean(token),
    staleTime: 60_000,
  });

  const palette = useMemo<GraphPalette>(
    () => ({
      canvas: tokens.bg.canvas,
      surface: tokens.bg.surface,
      text: tokens.text.primary,
      muted: tokens.text.secondary,
      border: tokens.border.default,
      accent: tokens.accent.default,
      series: SERIES,
    }),
    [],
  );

  const onSelect = useCallback(
    (id: string | null) => {
      setSelectedId(id);
      if (id && !sidePanel) setSheetOpen(true);
    },
    [sidePanel],
  );
  const locate = useCallback((id: string) => {
    setSelectedId(id);
    setFocus({ id, nonce: Date.now() });
  }, []);
  // Keep the selected user in the URL so a refresh or a shared link lands on them.
  // biome-ignore lint/correctness/useExhaustiveDependencies: router is stable; only react to selection
  useEffect(() => {
    router.setParams({ user: selectedId ?? undefined });
  }, [selectedId]);

  const tree = useMemo(
    () => (graphQuery.data ? inferInviteTree(graphQuery.data) : null),
    [graphQuery.data],
  );
  // Native: the canvas fills what's left of the (non-scrolling) body below
  // the toolbar, above the home indicator. Measured, because the toolbar and
  // the hint above it vary in height. Web: a tall canvas in a scrolling page.
  const canvasHeight = native
    ? bodyHeight > 0 && canvasTop > 0
      ? Math.max(320, bodyHeight - canvasTop - Math.max(insets.bottom, tokens.space.md))
      : Math.max(320, height - 330)
    : Math.max(420, Math.min(820, height - 230));
  const activeView = VIEWS.find((v) => v.key === view) ?? VIEWS[0];

  const renderCanvas = (data: AdminGraphResponse) => {
    const props = { data, selectedId, onSelect, focus, height: canvasHeight, palette };
    switch (view) {
      case "clusters":
        return <ClusterGraphView key="clusters" {...props} />;
      case "tree":
        return <TreeGraphView key="tree" {...props} />;
      case "list":
        return (
          <UsersTable
            key="list"
            data={data}
            selectedId={selectedId}
            onSelect={onSelect}
            height={canvasHeight}
            filter={search}
          />
        );
      default:
        return <ForceGraphView key="force" {...props} />;
    }
  };

  const renderDetail = (data: AdminGraphResponse, style: object) => (
    <UserDetailPanel
      data={data}
      selectedId={selectedId}
      onSelect={(id) => {
        setSelectedId(id);
        if (id) setFocus({ id, nonce: Date.now() });
      }}
      onLocate={
        view === "list"
          ? undefined
          : (id: string) => {
              locate(id);
              // On a phone the sheet covers the canvas; close it to show the move.
              setSheetOpen(false);
            }
      }
      onImpersonate={(node) => {
        setSheetOpen(false);
        onImpersonate(node);
      }}
      tree={view === "tree" && tree ? tree : undefined}
      style={style}
    />
  );

  return (
    <View style={styles.body} testID="admin-users">
      <View style={styles.toolbar}>
        <View style={styles.segment} testID="admin-users-views">
          {VIEWS.map((v) => (
            <Pressable
              key={v.key}
              onPress={() => setView(v.key)}
              style={[styles.segmentItem, view === v.key && styles.segmentActive]}
              accessibilityRole="button"
              accessibilityState={{ selected: view === v.key }}
              testID={`admin-users-view-${v.key}`}
            >
              <Text variant="label" tone={view === v.key ? "link" : "muted"}>
                {v.label}
              </Text>
            </Pressable>
          ))}
        </View>
        {graphQuery.data ? (
          <UserSearch
            nodes={graphQuery.data.nodes}
            value={search}
            onChange={setSearch}
            onPick={(id) => {
              locate(id);
              if (!sidePanel) setSheetOpen(true);
            }}
            placeholder={view === "list" ? "Filter users" : "Find a user by name or email"}
          />
        ) : null}
      </View>
      <Explainer
        label="How to read this view"
        text={(native ? activeView?.nativeHint : activeView?.hint) ?? ""}
        testID="admin-users-hint"
      />

      {graphQuery.isError ? (
        <Card>
          <Text tone="danger">{errorMessage(graphQuery.error)}</Text>
          <Button
            label="Retry"
            variant="secondary"
            onPress={() => void graphQuery.refetch()}
            style={styles.gap}
          />
        </Card>
      ) : null}
      {graphQuery.isLoading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={tokens.accent.default} />
        </View>
      ) : null}

      {graphQuery.data ? (
        <>
          <View
            style={[styles.layout, sidePanel ? styles.layoutWide : styles.layoutNarrow]}
            onLayout={(e) => setCanvasTop(e.nativeEvent.layout.y)}
          >
            <View style={styles.canvas}>{renderCanvas(graphQuery.data)}</View>
            {sidePanel
              ? renderDetail(graphQuery.data, { width: PANEL_WIDTH, maxHeight: canvasHeight })
              : null}
          </View>
          {!sidePanel ? (
            <Sheet
              visible={sheetOpen && selectedId !== null}
              onRequestClose={() => setSheetOpen(false)}
              testID="admin-user-sheet"
            >
              {renderDetail(graphQuery.data, {
                borderWidth: 0,
                padding: 0,
                maxHeight: height * 0.75,
              })}
            </Sheet>
          ) : null}
          {/* Native has no room under the canvas: it fills the screen. */}
          {native ? null : (
            <Text variant="caption" tone="muted">
              {graphQuery.data.nodes.length} users, {graphQuery.data.edges.length} friendships,
              computed {new Date(graphQuery.data.generatedAt).toLocaleString()}
            </Text>
          )}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: tokens.space.md },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    flexWrap: "wrap",
    zIndex: 20,
  },
  segment: {
    flexDirection: "row",
    backgroundColor: tokens.bg.surface,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    padding: 3,
    gap: 2,
  },
  segmentItem: {
    paddingVertical: 7,
    paddingHorizontal: tokens.space.md,
    borderRadius: tokens.radius.sm,
  },
  segmentActive: { backgroundColor: tokens.accent.muted },
  loading: { paddingVertical: tokens.space.xl, alignItems: "center" },
  layout: { gap: tokens.space.md },
  layoutWide: { flexDirection: "row", alignItems: "flex-start" },
  layoutNarrow: { flexDirection: "column" },
  canvas: { flex: 1, minWidth: 0 },
  gap: { marginTop: tokens.space.sm },
});
