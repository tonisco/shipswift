import { FlatList, StyleSheet, View } from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"

import { ThemedText } from "@/components/themed-text"
import { ThemedView } from "@/components/themed-view"
import { BottomTabInset, MaxContentWidth, Spacing } from "@/constants/theme"

interface DummyShipment {
  readonly id: string
  readonly reference: string
  readonly lane: string
  readonly mode: string
  readonly status: string
}

const DUMMY_SHIPMENTS: readonly DummyShipment[] = [
  {
    id: "1",
    reference: "SSW-2026-0101",
    lane: "Lagos -> Rotterdam",
    mode: "Ocean Freight",
    status: "In Transit (Dummy)",
  },
  {
    id: "2",
    reference: "SSW-2026-0102",
    lane: "Accra -> Hamburg",
    mode: "Air Freight",
    status: "Awaiting Intake (Dummy)",
  },
  {
    id: "3",
    reference: "SSW-2026-0103",
    lane: "Abidjan -> Antwerp",
    mode: "Ocean Freight",
    status: "Delivered (Dummy)",
  },
]

export default function ShipmentsScreen() {
  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <FlatList
          data={DUMMY_SHIPMENTS}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={
            <View style={styles.header}>
              <ThemedText type="subtitle">Shipments Preview</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                Placeholder list for R0 scaffolding. Live shipment endpoints arrive in R3.
              </ThemedText>
            </View>
          }
          renderItem={({ item }) => (
            <ThemedView type="backgroundElement" style={styles.card}>
              <View style={styles.cardRow}>
                <ThemedText type="smallBold">{item.reference}</ThemedText>
                <ThemedText type="small" style={styles.statusText}>
                  {item.status}
                </ThemedText>
              </View>
              <ThemedText type="default">{item.lane}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {item.mode}
              </ThemedText>
            </ThemedView>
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
  header: {
    gap: Spacing.one,
    marginBottom: Spacing.one,
  },
  card: {
    padding: Spacing.three,
    borderRadius: 12,
    gap: Spacing.one,
  },
  cardRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  statusText: {
    color: "#ff6b35",
    fontWeight: "600",
  },
})
