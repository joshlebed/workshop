import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import type { FriendUser } from "@workshop/shared/friends";
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Avatar, bodyType, PixelIcon, Text, tokens } from "../../theme";

/** Shared people-row geometry; the identity and action are sibling targets. */
export function FriendRow({
  person,
  subtitle,
  action,
  onPress,
  disabled = false,
  busy = false,
  loadImage = true,
  accessibilityLabel,
  testID,
}: {
  person: FriendUser;
  subtitle?: string;
  action?: ReactNode;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  /**
   * False draws initials without fetching the picture: a long list passes it
   * until the row has been on screen (`useSeenRows`).
   */
  loadImage?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const name = person.displayName?.trim() || "Someone";
  return (
    <View style={styles.row} testID={testID}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? `${name}${subtitle ? `, ${subtitle}` : ""}`}
        accessibilityHint={accessibilityLabel ? undefined : "View profile"}
        accessibilityState={{ disabled, busy }}
        aria-disabled={disabled}
        aria-busy={busy}
        disabled={disabled}
        onPress={onPress}
        testID={testID ? `${testID}-open` : undefined}
        style={({ pressed, hovered }) => [
          styles.identity,
          !disabled && (pressed || hovered) && styles.hover,
        ]}
      >
        <Avatar
          name={person.displayName}
          imageUrl={loadImage ? userAvatarImageUrl(person.userId, person.avatarVersion) : null}
          size="md"
        />
        <View style={styles.text}>
          <Text style={styles.name}>{name}</Text>
          {subtitle ? (
            <Text variant="label" tone="secondary">
              {subtitle}
            </Text>
          ) : null}
        </View>
      </Pressable>
      {action ? <View style={styles.action}>{action}</View> : null}
    </View>
  );
}

/** One quiet action style for Add, Requested and incoming-request controls. */
export function FriendAction({
  label,
  onPress,
  disabled = false,
  busy = false,
  quiet = false,
  selected = false,
  accessibilityLabel,
  testID,
}: {
  label: string;
  onPress?: () => void;
  disabled?: boolean;
  busy?: boolean;
  quiet?: boolean;
  /** Chosen, and a second tap undoes it. Keeps a border so it still reads as a button. */
  selected?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: disabled || busy, busy }}
      aria-disabled={disabled || busy}
      aria-busy={busy}
      disabled={disabled || busy}
      onPress={onPress}
      hitSlop={{ top: 6, bottom: 6 }}
      testID={testID}
      style={({ pressed, hovered }) => [
        styles.button,
        (quiet || disabled) && styles.quiet,
        selected && styles.selected,
        !disabled && !busy && (pressed || hovered) && styles.hover,
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={tokens.neon.pink} />
      ) : (
        <>
          {selected && <PixelIcon name="check" size={16} color={tokens.text.secondary} />}
          <Text style={[styles.actionLabel, (quiet || selected || disabled) && styles.secondary]}>
            {label}
          </Text>
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    minHeight: 56,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tokens.border.default,
  },
  identity: {
    flexGrow: 1,
    flexBasis: 152,
    minWidth: 0,
    alignSelf: "stretch",
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    paddingVertical: tokens.space.sm,
    paddingRight: tokens.space.sm,
  },
  text: { flex: 1, minWidth: 0, gap: tokens.space.xs },
  name: { ...bodyType("medium") },
  action: {
    marginLeft: "auto",
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.xs,
    paddingVertical: tokens.space.sm,
    paddingLeft: tokens.space.xs,
  },
  button: {
    minHeight: 44,
    minWidth: 64,
    paddingHorizontal: tokens.space.sm,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: tokens.bezel,
    borderRadius: tokens.radius.sm,
    borderColor: tokens.neon.pink,
  },
  quiet: { borderColor: "transparent" },
  selected: { flexDirection: "row", gap: tokens.space.xs, borderColor: tokens.border.default },
  hover: { backgroundColor: tokens.bg.surface },
  actionLabel: {
    ...bodyType("semibold"),
    fontSize: tokens.font.size.md,
    color: tokens.neon.pinkTint,
  },
  secondary: { color: tokens.text.secondary },
});
