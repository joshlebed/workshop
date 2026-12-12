// A quiet inset search field: a filled box with a leading pixel icon and a
// placeholder, a crisp 2px bezel that lights up pink when focused, and a clear
// button once there is text. Used by the challenge menu and the Add game
// screen; matching is `searchFold` in `lib/searchText.ts`.

import { useState } from "react";
import {
  Pressable,
  type ReturnKeyTypeOptions,
  StyleSheet,
  TextInput,
  View,
  type ViewStyle,
} from "react-native";
import { bodyType, glow, PixelIcon, type PixelIconName, tokens } from "../../theme";

interface SearchFieldProps {
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  testID: string;
  leadingIcon?: PixelIconName;
  returnKeyType?: ReturnKeyTypeOptions;
  onSubmitEditing?: () => void;
  onFocusChange?: (focused: boolean) => void;
  style?: ViewStyle;
}

export function SearchField({
  value,
  onChange,
  placeholder,
  testID,
  leadingIcon = "search",
  returnKeyType = "search",
  onSubmitEditing,
  onFocusChange,
  style,
}: SearchFieldProps) {
  const [focused, setFocused] = useState(false);
  const focus = (next: boolean) => {
    setFocused(next);
    onFocusChange?.(next);
  };
  return (
    // collapsable={false}: adding a shadow/glow only on focus can change the
    // native wrapper in Fabric and dismiss the keyboard on iOS 26.
    <View collapsable={false} style={[styles.search, style, focused && styles.searchFocused]}>
      <PixelIcon
        name={leadingIcon}
        size={16}
        color={
          focused
            ? tokens.neon.pink
            : leadingIcon === "link"
              ? tokens.neon.pinkTint
              : tokens.text.muted
        }
      />
      <TextInput
        value={value}
        onChangeText={onChange}
        onFocus={() => focus(true)}
        onBlur={() => focus(false)}
        onSubmitEditing={onSubmitEditing}
        placeholder={placeholder}
        placeholderTextColor={tokens.text.muted}
        accessibilityLabel={placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        returnKeyType={returnKeyType}
        clearButtonMode="never"
        style={styles.searchInput}
        testID={testID}
      />
      {value ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          onPress={() => onChange("")}
          hitSlop={8}
          style={styles.searchClear}
          testID={`${testID}-clear`}
        >
          <PixelIcon name="close" size={16} color={tokens.text.secondary} />
        </Pressable>
      ) : null}
    </View>
  );
}

const focusGlow = glow(tokens.neon.pinkGlow, 8);

const styles = StyleSheet.create({
  search: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    paddingLeft: tokens.space.md,
    paddingRight: tokens.space.xs,
    borderRadius: tokens.radius.md,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.canvas,
  },
  searchFocused: {
    borderColor: tokens.neon.pink,
    ...focusGlow,
  },
  searchInput: {
    ...bodyType(),
    flex: 1,
    minWidth: 0,
    paddingVertical: tokens.space.sm,
    color: tokens.text.primary,
    // ≥16px: iOS Safari zooms on smaller focused inputs (root CLAUDE.md).
    fontSize: tokens.font.size.md,
    // The box's own border is the focus ring; the browser's would box it.
    outlineStyle: "solid",
    outlineWidth: 0,
  },
  searchClear: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
});
