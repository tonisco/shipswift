import { useState } from "react"
import { Pressable, ScrollView, StyleSheet, Text } from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"

import { HintRow } from "@/components/hint-row"
import { ThemedText } from "@/components/themed-text"
import { ThemedView } from "@/components/themed-view"
import { BottomTabInset, MaxContentWidth, Spacing } from "@/constants/theme"
import { API_BASE_URL, getApiHealth } from "@/lib/api"
import { getAuthSessionPlaceholder } from "@/lib/auth-client"

type HealthCheckState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "ok"; readonly timestamp: string }
  | { readonly kind: "error"; readonly message: string }

export default function HomeScreen() {
  const [healthState, setHealthState] = useState<HealthCheckState>({ kind: "idle" })
  const authPlaceholder = getAuthSessionPlaceholder()

  async function handleCheckHealth() {
    setHealthState({ kind: "loading" })
    try {
      const response = await getApiHealth()
      setHealthState({ kind: "ok", timestamp: response.data.timestamp })
    } catch (error) {
      setHealthState({
        kind: "error",
        message: error instanceof Error ? error.message : "Unable to reach ShipSwift API.",
      })
    }
  }

  let healthLabel = "Not checked"
  if (healthState.kind === "loading") {
    healthLabel = "Checking /api/v1/health..."
  } else if (healthState.kind === "ok") {
    healthLabel = `OK (${healthState.timestamp})`
  } else if (healthState.kind === "error") {
    healthLabel = healthState.message
  }

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <ThemedView style={styles.heroCard}>
            <ThemedText type="smallBold" style={styles.badgeText}>
              R0 MOBILE SCAFFOLD
            </ThemedText>
            <ThemedText type="title" style={styles.heroTitle}>
              ShipSwift Mobile
            </ThemedText>
            <ThemedText type="small" style={styles.heroSubtitle}>
              Business shipping workspace companion for quotes, shipment milestones, and account
              security.
            </ThemedText>
          </ThemedView>

          <ThemedView type="backgroundElement" style={styles.panel}>
            <HintRow
              title="API Base URL"
              hint={<ThemedText type="code">{API_BASE_URL}</ThemedText>}
            />
            <HintRow
              title="Auth Client"
              hint={<ThemedText type="small">{authPlaceholder.provider}</ThemedText>}
            />
            <HintRow title="Health" hint={<ThemedText type="small">{healthLabel}</ThemedText>} />
          </ThemedView>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Check ShipSwift API health"
            onPress={() => {
              void handleCheckHealth()
            }}
            style={({ pressed }) => [styles.primaryButton, pressed && styles.buttonPressed]}
          >
            <Text style={styles.primaryButtonText}>Check API Health</Text>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: "center",
  },
  safeArea: {
    flex: 1,
    width: "100%",
    maxWidth: MaxContentWidth,
  },
  scrollContent: {
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.four,
    paddingBottom: BottomTabInset + Spacing.four,
    gap: Spacing.three,
  },
  heroCard: {
    backgroundColor: "#102b40",
    borderRadius: 12,
    padding: Spacing.four,
    gap: Spacing.two,
  },
  badgeText: {
    color: "#ff6b35",
    letterSpacing: 1,
  },
  heroTitle: {
    color: "#ffffff",
  },
  heroSubtitle: {
    color: "#e4e9ed",
  },
  panel: {
    gap: Spacing.three,
    padding: Spacing.three,
    borderRadius: 12,
  },
  primaryButton: {
    backgroundColor: "#ff6b35",
    borderRadius: 6,
    paddingVertical: 14,
    paddingHorizontal: Spacing.four,
    alignItems: "center",
  },
  buttonPressed: {
    opacity: 0.85,
  },
  primaryButtonText: {
    color: "#0b2132",
    fontWeight: "700",
    fontSize: 15,
  },
})
