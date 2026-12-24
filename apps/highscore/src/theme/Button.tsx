import {
  ActivityIndicator,
  Pressable,
  type PressableProps,
  StyleSheet,
  Text,
  type ViewStyle,
} from "react-native";
import { glow, tokens } from "./tokens";
import { buttonType } from "./type";

type Variant = "primary" | "filled" | "secondary" | "ghost" | "danger" | "contrast";
type Size = "md" | "lg";

export interface ButtonProps extends Omit<PressableProps, "children" | "style"> {
  label: string;
  onPress?: () => void;
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  disabled?: boolean;
  leftIcon?: React.ReactNode;
  testID?: string;
  style?: ViewStyle;
}

/**
 * Neon-sign button ("Neon Signage" v2): transparent fill, 2px bezel, lit
 * label. Primary is the pink sign — border + label in `primary` with
 * `primary.glow`; filled gives a compact primary action more weight.
 */
export function Button({
  label,
  onPress,
  variant = "primary",
  size = "md",
  loading = false,
  disabled = false,
  leftIcon,
  testID,
  style,
  ...rest
}: ButtonProps) {
  const isDisabled = disabled || loading;
  return (
    <Pressable
      {...rest}
      testID={testID}
      onPress={isDisabled ? undefined : onPress}
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      // RN-Web ignores accessibilityState; this is what marks the button disabled there.
      // Not while loading: that would drop the focus of the button just pressed.
      disabled={disabled}
      style={({ pressed }) => [
        styles.base,
        size === "lg" ? styles.sizeLg : styles.sizeMd,
        variantStyle[variant],
        (variant === "primary" || variant === "filled") && !isDisabled ? glowStyle : null,
        pressed && !isDisabled ? pressedStyle[variant] : null,
        isDisabled && !loading ? disabledStyle[variant] : null,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={labelColor[variant]} />
      ) : (
        <>
          {leftIcon}
          <Text
            style={[
              styles.label,
              buttonType(),
              { color: isDisabled ? tokens.text.secondary : labelColor[variant] },
            ]}
          >
            {label}
          </Text>
        </>
      )}
    </Pressable>
  );
}

const glowStyle = glow(tokens.neon.pinkGlow);

const styles = StyleSheet.create({
  base: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: tokens.space.sm,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    backgroundColor: "transparent",
  },
  sizeMd: { paddingVertical: 10, paddingHorizontal: tokens.space.lg, minHeight: 44 },
  sizeLg: { paddingVertical: 14, paddingHorizontal: tokens.space.xl, minHeight: 52 },
  label: { flexShrink: 1, textAlign: "center", fontSize: tokens.font.size.md },
});

const variantStyle: Record<Variant, ViewStyle> = {
  primary: { borderColor: tokens.neon.pink },
  filled: { borderColor: tokens.neon.pink, backgroundColor: tokens.neon.pink },
  secondary: { borderColor: tokens.border.default },
  ghost: { borderColor: "transparent" },
  danger: { borderColor: tokens.status.danger },
  // Filled light — reserved for the platform sign-in button, which has to
  // follow Apple's own shape rules rather than ours.
  contrast: { borderColor: tokens.text.primary, backgroundColor: tokens.text.primary },
};

const pressedStyle: Record<Variant, ViewStyle> = {
  primary: { backgroundColor: tokens.accent.muted },
  filled: { borderColor: tokens.neon.pinkTint, backgroundColor: tokens.neon.pinkTint },
  secondary: { backgroundColor: tokens.bg.elevated },
  ghost: { backgroundColor: tokens.bg.elevated },
  danger: { backgroundColor: "rgba(255,77,94,0.12)" },
  contrast: { opacity: 0.85 },
};

const labelColor: Record<Variant, string> = {
  primary: tokens.neon.pink,
  filled: tokens.text.onAccent,
  secondary: tokens.text.primary,
  ghost: tokens.text.primary,
  danger: tokens.status.danger,
  contrast: tokens.text.onAccent,
};

// Disabled: kill the neon — plain purple bezel, secondary label, no glow.
const disabledStyle: Record<Variant, ViewStyle> = {
  filled: { borderColor: tokens.border.default, backgroundColor: "transparent" },
  primary: { borderColor: tokens.border.default },
  secondary: { borderColor: tokens.border.default },
  ghost: { borderColor: "transparent" },
  danger: { borderColor: tokens.border.default },
  contrast: { borderColor: tokens.border.default, backgroundColor: "transparent" },
};
