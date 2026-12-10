import type { ComponentProps } from "react";
import { Pressable, StyleSheet } from "react-native";
import { useOpenProfile } from "../games/hooks/useOpenProfile";
import { Text } from "../theme";

type TextProps = ComponentProps<typeof Text>;

/**
 * A person's name that opens their profile (`/friends/:userId`). Use it
 * wherever a name is printed on its own — admin rows included — so every name
 * in HighScore is a way to the person. Don't put it inside another
 * `accessibilityRole="button"` Pressable: on web that nests `<button>`s.
 */
export function ProfileName({
  userId,
  children,
  variant,
  tone,
  numberOfLines = 1,
  style,
  pressableStyle,
  testID,
}: {
  userId: string;
  children: string;
  variant?: TextProps["variant"];
  tone?: TextProps["tone"];
  numberOfLines?: number;
  style?: TextProps["style"];
  pressableStyle?: ComponentProps<typeof Pressable>["style"];
  testID?: string;
}) {
  const openProfile = useOpenProfile();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="Opens their profile"
      onPress={() => openProfile(userId)}
      hitSlop={4}
      style={(state) => [
        styles.press,
        typeof pressableStyle === "function" ? pressableStyle(state) : pressableStyle,
        (state.pressed || (state as { hovered?: boolean }).hovered) && styles.pressed,
      ]}
      testID={testID}
    >
      <Text variant={variant} tone={tone} numberOfLines={numberOfLines} style={style}>
        {children}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  press: { flexShrink: 1, minWidth: 0 },
  pressed: { opacity: 0.6 },
});
