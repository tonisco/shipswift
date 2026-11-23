import "@/global.css"

import { Platform } from "react-native"

export const BrandPalette = {
  navy: "#102b40",
  navyDeep: "#0b2132",
  navySurface: "#16334a",
  navyElevated: "#1e3b52",
  orange: "#ff6b35",
  orangeHover: "#ff8254",
  ink: "#142d40",
  muted: "#596a78",
  mutedDark: "#b8c6d1",
  line: "#e4e9ed",
  surface: "#f3f6f8",
  white: "#ffffff",
} as const

export const Colors = {
  light: {
    text: BrandPalette.ink,
    background: BrandPalette.surface,
    backgroundElement: BrandPalette.white,
    backgroundSelected: BrandPalette.line,
    textSecondary: BrandPalette.muted,
    card: BrandPalette.white,
    cardForeground: BrandPalette.ink,
    primary: BrandPalette.orange,
    primaryForeground: BrandPalette.navyDeep,
    primaryHover: BrandPalette.orangeHover,
    secondary: BrandPalette.navy,
    secondaryForeground: BrandPalette.white,
    navy: BrandPalette.navy,
    navyDeep: BrandPalette.navyDeep,
    border: BrandPalette.line,
  },
  dark: {
    text: BrandPalette.surface,
    background: BrandPalette.navyDeep,
    backgroundElement: BrandPalette.navy,
    backgroundSelected: BrandPalette.navyElevated,
    textSecondary: BrandPalette.mutedDark,
    card: BrandPalette.navy,
    cardForeground: BrandPalette.white,
    primary: BrandPalette.orange,
    primaryForeground: BrandPalette.navyDeep,
    primaryHover: BrandPalette.orangeHover,
    secondary: BrandPalette.navyElevated,
    secondaryForeground: BrandPalette.white,
    navy: BrandPalette.navy,
    navyDeep: BrandPalette.navyDeep,
    border: "rgba(255, 255, 255, 0.14)",
  },
} as const

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark

export const Fonts = Platform.select({
  ios: {
    sans: "system-ui",
    serif: "ui-serif",
    rounded: "ui-rounded",
    mono: "ui-monospace",
  },
  default: {
    sans: "normal",
    serif: "serif",
    rounded: "normal",
    mono: "monospace",
  },
  web: {
    sans: "var(--font-display)",
    serif: "var(--font-serif)",
    rounded: "var(--font-rounded)",
    mono: "var(--font-mono)",
  },
})

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const

export const Radii = {
  control: 6,
  panel: 12,
  pill: 999,
} as const

export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0
export const MaxContentWidth = 800
