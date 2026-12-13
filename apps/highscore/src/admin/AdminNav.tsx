// The dashboard's navigation, drawn from `sections.ts` in two shapes:
//   sidebar: compact rows down the left edge of a wide screen, always there
//   menu:    full-width rows with a line saying what is inside, on the
//            dashboard's home on a phone (there is no room for a sidebar, and
//            ten destinations do not fit a tab row)
// A count beside a label means something is waiting there.

import { Platform, Pressable, StyleSheet, View } from "react-native";
import { PixelIcon, Text, tokens } from "../theme";
import { ADMIN_GROUPS, type AdminSection } from "./sections";

export type AdminNavBadges = Partial<Record<AdminSection, number>>;

interface Props {
  variant: "sidebar" | "menu";
  current: AdminSection;
  onNavigate: (section: AdminSection) => void;
  badges?: AdminNavBadges;
}

export function AdminNav({ variant, current, onNavigate, badges = {} }: Props) {
  const menu = variant === "menu";
  return (
    <View style={menu ? styles.menu : styles.sidebar} testID="admin-nav" role="navigation">
      {ADMIN_GROUPS.map((group) => {
        // The menu is shown on Today itself, so it does not list Today.
        const sections = menu ? group.sections.filter((s) => s.key !== "today") : group.sections;
        if (sections.length === 0) return null;
        return (
          <View key={group.label ?? "top"} style={menu ? styles.menuGroup : styles.sidebarGroup}>
            {group.label ? (
              <Text variant="overline" tone="muted" style={menu ? null : styles.sidebarGroupLabel}>
                {group.label}
              </Text>
            ) : null}
            <View>
              {sections.map((section) => {
                const active = section.key === current;
                const count = badges[section.key] ?? 0;
                return (
                  <Pressable
                    key={section.key}
                    onPress={() => onNavigate(section.key)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={
                      count > 0 ? `${section.label}, ${count} with the player last` : section.label
                    }
                    {...(Platform.OS === "web" && active ? { "aria-current": "page" } : {})}
                    style={({ pressed }) => [
                      menu ? styles.menuRow : styles.sidebarRow,
                      active && !menu ? styles.sidebarRowActive : null,
                      pressed ? styles.pressed : null,
                    ]}
                    testID={`admin-nav-${section.key}`}
                  >
                    <View style={styles.rowText}>
                      <Text
                        variant={menu ? "body" : "label"}
                        tone={active && !menu ? "link" : "primary"}
                        numberOfLines={1}
                      >
                        {section.label}
                      </Text>
                      {menu ? (
                        <Text variant="caption" tone="muted" numberOfLines={1}>
                          {section.summary}
                        </Text>
                      ) : null}
                    </View>
                    {count > 0 ? (
                      <Text
                        variant="label"
                        tone="spotlight"
                        testID={`admin-nav-badge-${section.key}`}
                      >
                        {count}
                      </Text>
                    ) : null}
                    {menu ? (
                      <PixelIcon name="chevron-right" size={16} color={tokens.text.secondary} />
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  sidebar: { gap: tokens.space.lg },
  sidebarGroup: { gap: tokens.space.xs },
  sidebarGroupLabel: { paddingHorizontal: tokens.space.md },
  sidebarRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    minHeight: 36,
    paddingHorizontal: tokens.space.md,
    borderRadius: tokens.radius.sm,
  },
  sidebarRowActive: { backgroundColor: tokens.accent.muted },
  menu: { gap: tokens.space.xl },
  menuGroup: { gap: tokens.space.xs },
  // Ruled, not boxed: the same quiet rows as the You page.
  menuRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    minHeight: 56,
    paddingVertical: tokens.space.sm,
    borderBottomWidth: 1,
    borderBottomColor: tokens.border.subtle,
  },
  rowText: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.7 },
});
