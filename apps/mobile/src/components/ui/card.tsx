import { StyleSheet, View, type ViewProps } from "react-native"

import { Radii, Spacing } from "@/constants/theme"
import { useTheme } from "@/hooks/use-theme"

export interface CardProps extends ViewProps {
  readonly variant?: "default" | "navy"
}

export function Card({ variant = "default", style, ...rest }: CardProps) {
  const theme = useTheme()

  const paletteStyle =
    variant === "navy"
      ? { backgroundColor: theme.navy, borderColor: theme.navy }
      : { backgroundColor: theme.card, borderColor: theme.border }

  return <View style={[styles.base, paletteStyle, style]} {...rest} />
}

const styles = StyleSheet.create({
  base: {
    borderRadius: Radii.panel,
    borderWidth: 1,
    padding: Spacing.three,
    gap: Spacing.two,
  },
})
