import { useState } from "react"
import { ActivityIndicator, FlatList, StyleSheet, TextInput, View } from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"

import { ThemedText } from "@/components/themed-text"
import { ThemedView } from "@/components/themed-view"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { BottomTabInset, BrandPalette, MaxContentWidth, Radii, Spacing } from "@/constants/theme"
import {
  ApiClientError,
  isNetworkOnline,
  lookupMobilePublicTracking,
  type MobilePublicTracking,
} from "@/lib/api"

type LookupState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "not_found"; readonly message: string }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "found"; readonly tracking: MobilePublicTracking }

function formatTimestamp(raw: string | null): string {
  if (!raw) return "Pending"
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? "Pending" : date.toLocaleString()
}

export default function GuestTrackingScreen() {
  const [reference, setReference] = useState("")
  const [state, setState] = useState<LookupState>({ kind: "idle" })

  async function handleLookup() {
    const cleaned = reference.trim().toUpperCase()
    if (cleaned.length < 6) {
      setState({
        kind: "error",
        message: "Enter a shipment reference (for example SS-A1B2C3D4E5).",
      })
      return
    }

    setState({ kind: "loading" })
    try {
      if (!(await isNetworkOnline())) {
        setState({
          kind: "error",
          message: "You appear to be offline. Reconnect to look up live tracking status.",
        })
        return
      }
      const response = await lookupMobilePublicTracking(cleaned)
      setState({ kind: "found", tracking: response.data })
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 404) {
        setState({ kind: "not_found", message: error.message })
        return
      }
      setState({
        kind: "error",
        message: error instanceof Error ? error.message : "Unable to look up tracking reference.",
      })
    }
  }

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <FlatList
          data={state.kind === "found" ? state.tracking.milestones : []}
          keyExtractor={(item, idx) => `${item.title}-${idx}`}
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={
            <View style={styles.headerBlock}>
              <ThemedText type="subtitle">Track a shipment</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                Enter your shipment reference without signing in to check approved milestone status.
              </ThemedText>

              <Card>
                <View style={styles.formGap}>
                  <ThemedText type="smallBold">Shipment reference</ThemedText>
                  <TextInput
                    style={styles.input}
                    value={reference}
                    onChangeText={setReference}
                    placeholder="SS-A1B2C3D4E5"
                    placeholderTextColor={BrandPalette.muted}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    accessibilityLabel="Shipment tracking reference"
                  />
                  <Button
                    label={state.kind === "loading" ? "Checking..." : "Track shipment"}
                    onPress={() => void handleLookup()}
                    disabled={state.kind === "loading"}
                  />
                </View>
              </Card>

              {state.kind === "loading" ? <ActivityIndicator color={BrandPalette.navy} /> : null}

              {state.kind === "not_found" ? (
                <Card>
                  <ThemedText type="smallBold">Reference not found</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {state.message}
                  </ThemedText>
                </Card>
              ) : null}

              {state.kind === "error" ? (
                <Card>
                  <ThemedText type="smallBold">Connection or lookup issue</ThemedText>
                  <ThemedText type="small" style={styles.errorText}>
                    {state.message}
                  </ThemedText>
                </Card>
              ) : null}

              {state.kind === "found" ? (
                <Card>
                  <View style={styles.cardRow}>
                    <ThemedText type="smallBold">{state.tracking.reference}</ThemedText>
                    <Badge label={state.tracking.status.replaceAll("_", " ")} variant="accent" />
                  </View>
                  <ThemedText type="subtitle">
                    {`${state.tracking.origin} -> ${state.tracking.destination}`}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {state.tracking.service}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {`Last milestone: ${formatTimestamp(state.tracking.lastMilestoneAt)}`}
                  </ThemedText>
                </Card>
              ) : null}
            </View>
          }
          renderItem={({ item }) => (
            <Card>
              <View style={styles.cardRow}>
                <ThemedText type="smallBold">{item.title}</ThemedText>
                <Badge label={item.status.replaceAll("_", " ")} variant="neutral" />
              </View>
              {item.location ? (
                <ThemedText type="small" themeColor="textSecondary">
                  {item.location}
                </ThemedText>
              ) : null}
              <ThemedText type="small" themeColor="textSecondary">
                {formatTimestamp(item.occurredAt)}
              </ThemedText>
            </Card>
          )}
        />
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
  listContent: {
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.four,
    paddingBottom: BottomTabInset + Spacing.four,
    gap: Spacing.three,
  },
  headerBlock: {
    gap: Spacing.three,
  },
  formGap: {
    gap: Spacing.two,
  },
  input: {
    borderWidth: 1,
    borderColor: BrandPalette.line,
    backgroundColor: BrandPalette.white,
    borderRadius: Radii.control,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    fontSize: 15,
    color: BrandPalette.ink,
  },
  cardRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: Spacing.two,
  },
  errorText: {
    color: "#B91C1C",
  },
})
