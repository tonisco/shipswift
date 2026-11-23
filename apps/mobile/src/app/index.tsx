import { useState } from "react"
import { ScrollView, StyleSheet } from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"

import { HintRow } from "@/components/hint-row"
import { ThemedText } from "@/components/themed-text"
import { ThemedView } from "@/components/themed-view"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { BottomTabInset, BrandPalette, MaxContentWidth, Spacing } from "@/constants/theme"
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
          <Card variant="navy" style={styles.heroCard}>
            <Badge label="R0 Mobile Scaffold" />
            <ThemedText type="title" style={styles.heroTitle}>
              ShipSwift Mobile
            </ThemedText>
            <ThemedText type="small" style={styles.heroSubtitle}>
              Business shipping workspace companion for quotes, shipment milestones, and account
              security.
            </ThemedText>
          </Card>

          <Card style={styles.infoCard}>
            <HintRow
              title="API Base URL"
              hint={<ThemedText type="code">{API_BASE_URL}</ThemedText>}
            />
            <HintRow
              title="Auth Client"
              hint={<ThemedText type="small">{authPlaceholder.provider}</ThemedText>}
            />
            <HintRow title="Health" hint={<ThemedText type="small">{healthLabel}</ThemedText>} />
          </Card>

          <Button
            label={healthState.kind === "loading" ? "Checking API Health..." : "Check API Health"}
            disabled={healthState.kind === "loading"}
            accessibilityLabel="Check ShipSwift API health"
            onPress={() => {
              void handleCheckHealth()
            }}
          />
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
    padding: Spacing.four,
  },
  heroTitle: {
    color: BrandPalette.white,
  },
  heroSubtitle: {
    color: BrandPalette.line,
  },
  infoCard: {
    gap: Spacing.three,
  },
})
