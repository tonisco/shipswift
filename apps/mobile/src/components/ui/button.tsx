import {
  Pressable,
  type PressableProps,
  type StyleProp,
  StyleSheet,
  Text,
  type ViewStyle,
} from "react-native"

import { Radii, Spacing } from "@/constants/theme"
import { useTheme } from "@/hooks/use-theme"

export type ButtonVariant = "primary" | "secondary" | "outline"

export interface ButtonProps extends Omit<PressableProps, "style"> {
  readonly label: string
  readonly variant?: ButtonVariant
  readonly style?: StyleProp<ViewStyle>
}

export function Button({ label, variant = "primary", disabled, style, ...rest }: ButtonProps) {
  const theme = useTheme()

  const containerColors: ViewStyle =
    variant === "secondary"
      ? { backgroundColor: theme.secondary, borderColor: theme.secondary }
      : variant === "outline"
        ? { backgroundColor: "transparent", borderColor: theme.border }
        : { backgroundColor: theme.primary, borderColor: theme.primary }

  const textColor =
    variant === "secondary"
      ? theme.secondaryForeground
      : variant === "outline"
        ? theme.text
        : theme.primaryForeground

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={rest.accessibilityLabel ?? label}
      disabled={disabled}
      style={({ pressed }) => [
        styles.base,
        containerColors,
        pressed && !disabled && styles.pressed,
        disabled && styles.disabled,
        style,
      ]}
      {...rest}
    >
      <Text style={[styles.label, { color: textColor }]}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  base: {
    minHeight: 44,
    borderRadius: Radii.control,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: Spacing.four,
    alignItems: "center",
    justifyContent: "center",
  },
  label: {
    fontSize: 15,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.85,
  },
  disabled: {
    opacity: 0.5,
  },
})
