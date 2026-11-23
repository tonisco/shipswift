import { StyleSheet, Text, type TextStyle, View, type ViewStyle } from "react-native"

import { Radii, Spacing } from "@/constants/theme"
import { useTheme } from "@/hooks/use-theme"

export interface BadgeProps {
  readonly label: string
  readonly variant?: "accent" | "neutral"
}

export function Badge({ label, variant = "accent" }: BadgeProps) {
  const theme = useTheme()

  const containerStyle: ViewStyle =
    variant === "neutral"
      ? { backgroundColor: theme.backgroundSelected, borderColor: theme.border }
      : { backgroundColor: "rgba(255, 107, 53, 0.14)", borderColor: "rgba(255, 107, 53, 0.35)" }

  const textStyle: TextStyle =
    variant === "neutral" ? { color: theme.textSecondary } : { color: theme.primary }

  return (
    <View style={[styles.base, containerStyle]}>
      <Text style={[styles.text, textStyle]}>{label}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  base: {
    alignSelf: "flex-start",
    borderRadius: Radii.pill,
    borderWidth: 1,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
  },
  text: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.6,
    textTransform: "uppercase",
  },
})
