import { getTemplate, type ListTemplate } from "@workshop/shared/templates";
import {
  Button,
  EmojiBadge,
  type ListColorKey,
  ListRow,
  layout,
  SectionHeader,
  Text,
  tokens,
} from "@workshop/ui";
import { ActivityIndicator, StyleSheet, View } from "react-native";

/**
 * The starters on an empty home (4.2), most common first. Each makes a
 * ready list in one tap; "Blank list" is the blank template.
 */
export const HOME_STARTER_IDS = ["movie_watchlist", "date_ideas", "shared_todo"] as const;

function starters(): ListTemplate[] {
  return HOME_STARTER_IDS.map((id) => getTemplate(id)).filter((t): t is ListTemplate => !!t);
}

/**
 * Home with nothing on it. Brand new: starters (the only create affordance;
 * there is no FAB while empty).
 * Every list hidden: says so and links to them.
 */
export function HomeEmpty({
  hiddenCount,
  pendingTemplateId,
  onCreate,
  onMoreTemplates,
  onOpenHidden,
}: {
  hiddenCount: number;
  pendingTemplateId: string | null;
  onCreate: (template: ListTemplate) => void;
  onMoreTemplates: () => void;
  onOpenHidden: () => void;
}) {
  if (hiddenCount > 0) {
    return (
      <View style={styles.root} testID="home-all-hidden">
        <Text tone="secondary" style={[styles.lead, styles.leadAboveRow]}>
          All your lists are hidden.
        </Text>
        <ListRow
          title={`${hiddenCount} hidden ${hiddenCount === 1 ? "list" : "lists"}`}
          chevron
          onPress={onOpenHidden}
          testID="home-hidden-link"
        />
        <View style={styles.more}>
          <Button
            label="New list"
            variant="ghost"
            onPress={onMoreTemplates}
            style={styles.flush}
            testID="home-new-list"
          />
        </View>
      </View>
    );
  }

  const blank = getTemplate("blank_list");
  const busy = pendingTemplateId !== null;
  const row = (t: ListTemplate, title: string, testID: string) => (
    <ListRow
      key={t.id}
      title={title}
      subtitle={t.description}
      leading={
        <EmojiBadge
          emoji={t.defaults.emoji}
          color={tokens.list[t.defaults.color as ListColorKey]}
        />
      }
      trailing={
        pendingTemplateId === t.id ? (
          <ActivityIndicator color={tokens.text.muted} accessibilityLabel="Creating" />
        ) : undefined
      }
      disabled={busy}
      onPress={() => onCreate(t)}
      accessibilityLabel={title}
      accessibilityHint="Creates the list and opens it"
      testID={testID}
    />
  );

  return (
    <View style={styles.root} testID="home-empty">
      <SectionHeader title="Start with" />
      {/* The same names as the template picker (5, critique: home said
          "Movies to watch", the picker "Movie watchlist"). */}
      {starters().map((t) => row(t, t.displayName, `home-starter-${t.id}`))}
      {blank ? row(blank, blank.displayName, "home-starter-blank_list") : null}
      <View style={styles.more}>
        <Button
          label="More templates"
          variant="ghost"
          onPress={onMoreTemplates}
          disabled={busy}
          style={styles.flush}
          testID="home-more-templates"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // A ghost button's label lines up with the row titles' left edge.
  flush: { marginLeft: -(tokens.space.lg + 1) },
  root: { paddingTop: layout.contentTopGap, paddingBottom: layout.bottomInset },
  lead: { paddingHorizontal: layout.gutter },
  leadAboveRow: { paddingBottom: tokens.space.sm },
  more: {
    paddingHorizontal: layout.gutter,
    paddingTop: tokens.space.md,
    alignItems: "flex-start",
  },
});
