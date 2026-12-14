// HighScore's admin dashboard: one screen for everything operator-only. What
// is in it and in what order is `src/admin/sections.ts`; this file is the
// frame around the sections.
//
//   wide screen  → a sidebar with every section, the open one beside it
//   phone        → `/admin` is Today plus the menu; a section opens above it and
//                  Back returns to the previous screen
//
// The open section lives in the URL (`/admin?tab=feedback`) so links and
// refresh work; a bare `/admin` is Today. The server gates every endpoint
// (403 for non-admins); `user.isAdmin` only decides whether to render the
// dashboard or the "admins only" note. Not wrapped in `Screen`: the user
// graph wants the whole viewport, so the dashboard manages its own column.

import { useQueryClient } from "@tanstack/react-query";
import { ADMIN_ANALYTICS_RANGES, type AdminAnalyticsRange } from "@workshop/shared/constants";
import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Platform, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AdminNav, type AdminNavBadges } from "../admin/AdminNav";
import { AnalyticsPanel } from "../admin/AnalyticsPanel";
import { FeedbackPanel } from "../admin/FeedbackPanel";
import { useInbox } from "../admin/feedbackQuery";
import { ImpersonationPanel } from "../admin/ImpersonationPanel";
import { MessagesPanel } from "../admin/MessagesPanel";
import { PlayTimePanel } from "../admin/PlayTimePanel";
import { PushPanel } from "../admin/PushPanel";
import { AdminContentWidth } from "../admin/parts";
import { ReleaseNudgePanel } from "../admin/ReleaseNudgePanel";
import {
  type AdminSection,
  adminSectionInfo,
  adminSectionParam,
  resolveAdminSection,
} from "../admin/sections";
import { TodayPanel } from "../admin/TodayPanel";
import { UsersPanel } from "../admin/UsersPanel";
import { useAdminLinkHistory, useAdminRoute } from "../admin/useAdminRoute";
import { FeedbackButton, feedbackButtonInset } from "../feedback/FeedbackButton";
import { useAuth } from "../hooks/useAuth";
import { Card, IconButton, PixelIcon, Text, tokens } from "../theme";

/** Window width from which the sidebar shows. Below it, home carries the menu. */
const SIDEBAR_FROM = 1000;
const SIDEBAR_WIDTH = 216;
/** Charts and tables stop growing here; wider than this is wasted eye travel. */
const CONTENT_MAX = 1280;
/** The user graph and the play-time lanes use everything they are given. */
const FULL_WIDTH: AdminSection[] = ["users", "playtime"];

export default function Admin() {
  const focused = useIsFocused();
  // A history entry must not keep polling or navigating in the background.
  return Platform.OS === "web" && !focused ? null : <AdminDashboard />;
}
function AdminDashboard() {
  const { user } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { params, go, up, close } = useAdminRoute();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // The last row scrolls clear of the floating Feedback button.
  const feedbackInset = Math.max(feedbackButtonInset(insets.bottom), tokens.space.xxl);
  const isAdmin = Boolean(user?.isAdmin);
  const sidebar = isAdmin && width >= SIDEBAR_FROM;

  useAdminLinkHistory(params, width, isAdmin && !sidebar);
  const section = resolveAdminSection(params.tab);
  const info = adminSectionInfo(section);
  // A section's own params (the users view, the play-time player) belong to
  // it: leaving the section drops them so the next URL says only where you are.
  const range = ADMIN_ANALYTICS_RANGES.find((n) => String(n) === params.range) ?? 30;
  const setRange = (n: AdminAnalyticsRange) => go({ range: String(n) });
  const navigate = (next: AdminSection, feedbackId?: string) =>
    go({
      tab: adminSectionParam(next),
      feedbackId,
      range:
        ["overview", "activation", "health"].includes(next) &&
        ["overview", "activation", "health"].includes(section)
          ? params.range
          : undefined,
    });

  // Conversations due for review feed the badge even when Feedback shows all activity.
  const newFeedback = useInbox("players", "", isAdmin);
  const newCount = newFeedback.data?.pages[0]?.counts.playerLast ?? 0;
  const badges: AdminNavBadges = { feedback: newCount };

  // On native the Users section is a fixed, non-scrolling column so the
  // canvas owns pan and pinch; everything else scrolls as usual.
  const fixedBody = section === "users" && Platform.OS !== "web";
  const [body, setBody] = useState({ width: 0, height: 0 });
  const gutter = width >= 600 ? tokens.space.xl : tokens.space.lg;
  const available =
    (body.width > 0 ? body.width : width - (sidebar ? SIDEBAR_WIDTH : 0)) - gutter * 2;
  const contentWidth = FULL_WIDTH.includes(section) ? available : Math.min(available, CONTENT_MAX);

  const onSessionChanged = useCallback(() => {
    queryClient.clear();
    router.dismissTo("/");
  }, [queryClient, router]);

  const renderSection = () => {
    switch (section) {
      case "today":
        return (
          <TodayPanel
            onNavigate={navigate}
            onNewFeedback={(id) => go({ tab: "feedback", filter: "players", feedbackId: id })}
            showMenu={!sidebar}
            badges={badges}
          />
        );

      case "overview":
        return <AnalyticsPanel view="activity" range={range} onRange={setRange} />;
      case "activation":
        return <AnalyticsPanel view="activation" range={range} onRange={setRange} />;
      case "health":
        return <AnalyticsPanel view="health" range={range} onRange={setRange} />;
      case "playtime":
        return <PlayTimePanel />;
      case "users":
        return (
          <UsersPanel
            bodyHeight={body.height - BODY_TOP}
            onImpersonate={(node) => {
              go({ tab: "impersonate", user: node.id });
            }}
          />
        );
      case "impersonate":
        return (
          <ImpersonationPanel
            key={params.user}
            onSessionChanged={onSessionChanged}
            targetId={params.user}
          />
        );
      case "messages":
        return (
          <MessagesPanel
            userId={typeof params.user === "string" && params.user ? params.user : null}
            onSelect={(id) => go({ user: id ?? undefined })}
          />
        );
      case "push":
        return <PushPanel />;
      case "release":
        return <ReleaseNudgePanel />;
    }
  };

  // A phone's home is titled for the dashboard; everything else for itself.
  const title = !isAdmin || (section === "today" && !sidebar) ? "Admin" : info.label;
  const [readingFeedback, setReadingFeedback] = useState(false);
  const showBack = isAdmin && !sidebar && section !== "today";

  return (
    <View style={styles.root} testID="admin">
      {/* Always the first child, shown or not, so crossing the breakpoint
          never remounts the section beside it. */}
      {sidebar ? (
        <View style={styles.sidebar} testID="admin-sidebar">
          <View style={styles.brand}>
            <Text variant="overline" tone="muted">
              HighScore
            </Text>
            <Text variant="heading">Admin</Text>
          </View>
          <ScrollView contentContainerStyle={styles.sidebarScroll}>
            <AdminNav variant="sidebar" current={section} onNavigate={navigate} badges={badges} />
          </ScrollView>
        </View>
      ) : null}

      <View style={styles.main}>
        <View
          style={[
            styles.header,
            { paddingHorizontal: gutter },
            section === "feedback" && readingFeedback && { display: "none" },
          ]}
        >
          {showBack ? (
            <IconButton
              accessibilityLabel={Platform.OS === "web" ? "Back to the admin menu" : "Back"}
              onPress={() => (Platform.OS === "web" ? navigate("today") : up({ tab: undefined }))}
              style={styles.back}
              testID="admin-back"
            >
              <PixelIcon name="chevron-left" size={24} color={tokens.text.primary} />
            </IconButton>
          ) : null}
          <Text
            variant="title"
            numberOfLines={1}
            style={styles.title}
            accessibilityRole="header"
            testID="admin-title"
          >
            {title}
          </Text>
          <IconButton
            accessibilityLabel="Close admin"
            onPress={close}
            style={styles.close}
            testID="admin-close"
          >
            <PixelIcon name="close" size={24} color={tokens.text.secondary} />
          </IconButton>
        </View>

        {!isAdmin ? (
          <View style={[styles.body, { paddingHorizontal: gutter }]}>
            <Card>
              <Text variant="heading">Admins only</Text>
              <Text tone="secondary" style={styles.gap}>
                This dashboard is only available to HighScore admins.
              </Text>
            </Card>
          </View>
        ) : section === "feedback" ? (
          <View
            style={{ flex: 1 }}
            onLayout={(e) =>
              setBody({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })
            }
          >
            <AdminContentWidth width={available + gutter * 2}>
              <FeedbackPanel onReading={setReadingFeedback} />
            </AdminContentWidth>
          </View>
        ) : (
          <ScrollView
            contentContainerStyle={[
              styles.body,
              { paddingHorizontal: gutter, paddingBottom: feedbackInset },
            ]}
            keyboardShouldPersistTaps="handled"
            scrollEnabled={!fixedBody}
            onLayout={(e) =>
              setBody({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })
            }
          >
            <AdminContentWidth width={contentWidth}>
              <View style={{ width: "100%", maxWidth: contentWidth }}>{renderSection()}</View>
            </AdminContentWidth>
          </ScrollView>
        )}
        {/* Inside `main`, so it sits beside the sidebar, not over it. */}
        {section !== "feedback" && <FeedbackButton />}
      </View>
    </View>
  );
}

/** Space between the header and a section's first row. */
const BODY_TOP = tokens.space.sm;

const styles = StyleSheet.create({
  root: { flex: 1, flexDirection: "row" },
  // A second, slightly raised neutral so the navigation reads as furniture
  // and the section beside it as the page.
  sidebar: {
    width: SIDEBAR_WIDTH,
    backgroundColor: tokens.bg.surface,
    borderRightWidth: tokens.bezel,
    borderRightColor: tokens.border.default,
  },
  brand: {
    paddingHorizontal: tokens.space.xl,
    paddingTop: tokens.space.xl,
    paddingBottom: tokens.space.lg,
    gap: 2,
  },
  sidebarScroll: { paddingHorizontal: tokens.space.md, paddingBottom: tokens.space.xl },
  main: { flex: 1, minWidth: 0 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingTop: tokens.space.lg,
    paddingBottom: tokens.space.md,
    gap: tokens.space.xs,
  },
  // The icon buttons are 40px boxes around a 24px glyph: pull them out so
  // the glyphs, not the boxes, sit on the page's edges.
  back: { marginLeft: -tokens.space.sm },
  close: { marginRight: -tokens.space.sm },
  title: { flex: 1, minWidth: 0 },
  body: { paddingTop: BODY_TOP, paddingBottom: tokens.space.xxl },
  gap: { marginTop: tokens.space.sm },
});
