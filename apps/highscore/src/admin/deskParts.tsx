import { errorMessage } from "@workshop/api-client/api";
import type {
  InboxState,
  Intent,
  IssueState,
  Report,
  Target,
  TaskStage,
} from "@workshop/shared/feedbackDesk";
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from "react-native";
import { bodyType, IconButton, PixelIcon, Text, tokens } from "../theme";

export const stateName: Record<InboxState, string> = {
  open: "Needs us",
  player: "Waiting for player",
  team: "Waiting for team",
  closed: "Closed",
};
export const issueName: Record<IssueState, string> = {
  investigating: "Investigating",
  planned: "Planned",
  released: "Released",
  declined: "Declined",
};
export const stageName: Record<TaskStage, string> = {
  working: "In progress",
  attention: "Needs input",
  review: "In review",
  completed: "Completed",
  failed: "Failed",
};
export const intentName: Record<Intent, string> = { investigate: "Investigate", fix: "Fix" };
export const targetName: Record<Target, string> = { web: "Web", ios: "iOS" };
export function sender(r: Report) {
  return r.user.displayName?.trim() || r.user.email || "Player";
}
export function quantity(n: number, noun: string) {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

export function Action({
  label,
  onPress,
  disabled = false,
  quiet = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  quiet?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.action, (pressed || disabled) && s.faded]}
    >
      <Text variant="label" tone={quiet ? "secondary" : "link"} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}
export function Choices<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Partial<Record<T, string>>;
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={s.wrap}>
      {(Object.keys(options) as T[]).map((key) => (
        <Pressable
          key={key}
          accessibilityRole="button"
          accessibilityState={{ selected: key === value }}
          onPress={() => onChange(key)}
          style={({ pressed }) => [s.choice, key === value && s.on, pressed && s.faded]}
        >
          <Text variant="label" tone={key === value ? "link" : "secondary"}>
            {options[key]}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Field({
  label,
  placeholder,
  value,
  set,
  limit,
  multi = false,
}: {
  label: string;
  placeholder?: string;
  value: string;
  set: (v: string) => void;
  limit: number;
  multi?: boolean;
}) {
  return (
    <View style={s.tight}>
      <Text variant="label">{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholder={placeholder}
        placeholderTextColor={tokens.text.muted}
        value={value}
        onChangeText={set}
        maxLength={limit}
        multiline={multi}
        style={[s.input, multi && s.multi]}
      />
    </View>
  );
}
export function Search({
  value,
  set,
  placeholder,
}: {
  value: string;
  set: (v: string) => void;
  placeholder: string;
}) {
  return (
    <View style={[s.row, s.search]}>
      <PixelIcon name="search" size={16} color={tokens.text.secondary} />
      <TextInput
        accessibilityLabel={placeholder}
        placeholder={placeholder}
        value={value}
        autoCapitalize="none"
        autoCorrect={false}
        placeholderTextColor={tokens.text.muted}
        maxLength={160}
        onChangeText={set}
        style={[s.flex, s.searchText]}
      />
      {!!value && (
        <IconButton accessibilityLabel="Clear search" onPress={() => set("")}>
          <PixelIcon name="close" size={16} color={tokens.text.secondary} />
        </IconButton>
      )}
    </View>
  );
}
export function Failure({ error, reload }: { error: unknown; reload?: () => void }) {
  if (!error) return null;
  return (
    <View style={s.tight}>
      <Text tone="danger">{errorMessage(error, "Couldn't load feedback.")}</Text>
      {reload && <Action label="Refresh" onPress={reload} />}
    </View>
  );
}
export function Loading({
  error,
  reload,
  back,
}: {
  error: unknown;
  reload: () => void;
  back?: () => void;
}) {
  return (
    <View style={s.pad}>
      {back && <Action label="Back" onPress={back} />}
      {error ? (
        <Failure error={error} reload={reload} />
      ) : (
        <ActivityIndicator color={tokens.neon.pink} />
      )}
    </View>
  );
}
export function Bar({
  back,
  children,
  action,
}: {
  back: () => void;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <View style={[s.row, s.bar]}>
      <IconButton accessibilityLabel="Back to previous view" onPress={back}>
        <PixelIcon name="chevron-left" color={tokens.text.primary} />
      </IconButton>
      <View style={s.flex}>{children}</View>
      {action}
    </View>
  );
}
export const s = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  apart: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  pad: { padding: 16, gap: 16, paddingBottom: 54 },
  body: { gap: 12 },
  tight: { gap: 4 },
  bar: {
    paddingLeft: 4,
    paddingRight: 16,
    paddingVertical: 8,
    borderBottomColor: tokens.border.subtle,
    borderBottomWidth: 1,
  },
  block: { borderTopColor: tokens.border.subtle, borderTopWidth: 1, paddingTop: 12, gap: 10 },
  line: { borderBottomWidth: 1, borderColor: tokens.border.subtle, paddingVertical: 14, gap: 6 },
  action: { minHeight: 40, justifyContent: "center", alignSelf: "center", flexShrink: 1 },
  choice: {
    minHeight: 38,
    paddingHorizontal: 10,
    justifyContent: "center",
    backgroundColor: tokens.bg.surface,
    borderRadius: tokens.radius.sm,
  },
  on: { backgroundColor: tokens.accent.muted },
  faded: { opacity: 0.55 },
  inset: {
    backgroundColor: tokens.bg.surface,
    padding: 12,
    gap: 8,
    borderRadius: tokens.radius.sm,
  },
  input: {
    ...bodyType("regular"),
    fontSize: 16,
    color: tokens.text.primary,
    backgroundColor: tokens.bg.surface,
    padding: 12,
    borderColor: tokens.border.subtle,
    borderWidth: 1,
    borderRadius: tokens.radius.sm,
    minHeight: 46,
  },
  multi: { minHeight: 100, textAlignVertical: "top" },
  search: {
    minHeight: 44,
    paddingLeft: 12,
    backgroundColor: tokens.bg.surface,
    borderRadius: tokens.radius.sm,
  },
  searchText: {
    ...bodyType("regular"),
    fontSize: 16,
    color: tokens.text.primary,
    minHeight: 44,
    paddingVertical: 6,
  },
});
