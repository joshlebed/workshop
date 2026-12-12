// A quiet inset search field: a filled box with the magnifier and a
// placeholder, no border until focused (then the one pink focus color), and a
// clear button once there is text. Used by the challenge menu and the Add game
// screen; matching is `searchFold` in `lib/searchText.ts`.

import { type RefObject, useState } from "react";
import {
  Pressable,
  StyleSheet,
  TextInput,
  type TextInputInstance,
  View,
  type ViewStyle,
} from "react-native";
import { bodyType, PixelIcon, tokens } from "../../theme";

interface SearchFieldProps {
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  testID: string;
  onFocusChange?: (focused: boolean) => void;
  /** Return key on the keyboard. */
  onSubmit?: () => void;
  /** To focus the box from outside (Add game's "Add it by link" row). */
  inputRef?: RefObject<TextInputInstance | null>;
  style?: ViewStyle;
}

export function SearchField({
  value,
  onChange,
  placeholder,
  testID,
  onFocusChange,
  onSubmit,
  inputRef,
  style,
}: SearchFieldProps) {
  const [focused, setFocused] = useState(false);
  const focus = (next: boolean) => {
    setFocused(next);
    onFocusChange?.(next);
  };
  return (
    <View style={[styles.search, style, focused && styles.searchFocused]}>
      <PixelIcon name="search" size={16} color={focused ? tokens.neon.pink : tokens.text.muted} />
      <TextInput
        ref={inputRef}
        value={value}
        onChangeText={onChange}
        onFocus={() => focus(true)}
        onBlur={() => focus(false)}
        onSubmitEditing={onSubmit}
        placeholder={placeholder}
        placeholderTextColor={tokens.text.muted}
        accessibilityLabel={placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        returnKeyType="search"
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

const styles = StyleSheet.create({
  search: {
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    paddingLeft: tokens.space.md,
    paddingRight: tokens.space.xs,
    borderRadius: tokens.radius.md,
    borderWidth: 1,
    borderColor: "transparent",
    backgroundColor: tokens.bg.canvas,
  },
  searchFocused: { borderColor: tokens.neon.pink },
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
