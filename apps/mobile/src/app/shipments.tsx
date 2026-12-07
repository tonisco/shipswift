import * as Network from "expo-network"
import { useFocusEffect, useRouter } from "expo-router"
import { useCallback, useEffect, useRef, useState } from "react"
import { ActivityIndicator, AppState, FlatList, Pressable, StyleSheet, View } from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"

import { ThemedText } from "@/components/themed-text"
import { ThemedView } from "@/components/themed-view"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { BottomTabInset, BrandPalette, MaxContentWidth, Spacing } from "@/constants/theme"
import {
  ApiClientError,
  flushPendingMobileWrites,
  getMobileMe,
  getMobileShipmentDetail,
  getMobileShipments,
  isNetworkOnline,
  type MobileShipment,
} from "@/lib/api"
import {
  buildScopedCacheKey,
  getLastWorkspace,
  readCachedSnapshot,
  setLastWorkspace,
  writeCachedSnapshot,
} from "@/lib/offline-cache"

type ShipmentsViewState =
  | { readonly kind: "loading" }
  | { readonly kind: "unauthenticated" }
  | { readonly kind: "error"; readonly message: string }
  | {
      readonly kind: "ready"
      readonly shipments: readonly MobileShipment[]
      readonly offline: boolean
      readonly lastSyncedAt: string | null
    }

const CACHE_KEY_PREFIX = "shipswift_mobile_shipments_v1_"

function formatDateTime(raw: string | null | undefined): string {
  if (!raw) return "Pending"
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? "Pending" : date.toLocaleString()
}

function statusVariant(status: string): "accent" | "neutral" {
  return status === "delivered" || status === "in_transit" || status === "awaiting_pickup"
    ? "accent"
    : "neutral"
}

export default function ShipmentsScreen() {
  const router = useRouter()
  const [state, setState] = useState<ShipmentsViewState>({ kind: "loading" })
  const [selectedShipment, setSelectedShipment] = useState<MobileShipment | null>(null)
  const selectedShipmentIdRef = useRef<string | null>(null)
  const workspaceRef = useRef<{ userId: string; role: string; companyId: string | null } | null>(
    null,
  )
  const listEpochRef = useRef(0)
  const loadMoreSeqRef = useRef(0)
  const detailSeqRef = useRef(0)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)

  const clearSelection = useCallback(() => {
    detailSeqRef.current += 1
    selectedShipmentIdRef.current = null
    setSelectedShipment(null)
    setDetailLoading(false)
    setDetailError(null)
  }, [])

  const openShipmentDetail = useCallback(
    async (shipmentId: string) => {
      const epoch = listEpochRef.current
      const seq = ++detailSeqRef.current
      const isCurrent = () => epoch === listEpochRef.current && seq === detailSeqRef.current
      selectedShipmentIdRef.current = shipmentId
      setDetailError(null)
      if (state.kind === "ready" && state.offline) {
        const cachedMatch = state.shipments.find((s) => s.id === shipmentId) ?? null
        if (cachedMatch) {
          setSelectedShipment(cachedMatch)
          return
        }
      }
      setDetailLoading(true)
      try {
        const { data } = await getMobileShipmentDetail(shipmentId)
        if (!isCurrent()) return
        setSelectedShipment(data)
      } catch (error) {
        if (!isCurrent()) return
        clearSelection()
        if (error instanceof ApiClientError && error.status === 401) {
          workspaceRef.current = null
          listEpochRef.current += 1
          setNextCursor(null)
          setState({ kind: "unauthenticated" })
          return
        }
        setDetailError(error instanceof Error ? error.message : "Unable to load shipment details.")
      } finally {
        if (isCurrent()) setDetailLoading(false)
      }
    },
    [clearSelection, state],
  )

  const refreshShipmentsState = useCallback(async () => {
    const epoch = ++listEpochRef.current
    setSelectedShipment(null)
    setNextCursor(null)
    setLoadingMore(false)
    setDetailLoading(false)
    setDetailError(null)
    setState({ kind: "loading" })

    try {
      const online = await isNetworkOnline()
      if (!online) {
        const workspace = workspaceRef.current
        const pointer = workspace
          ? { userId: workspace.userId, companyId: workspace.companyId }
          : await getLastWorkspace()
        const cacheKey = buildScopedCacheKey(CACHE_KEY_PREFIX, pointer)
        const cached = await readCachedSnapshot<MobileShipment>(cacheKey)
        if (epoch !== listEpochRef.current) return
        if (cached) {
          setState({
            kind: "ready",
            shipments: cached.items,
            offline: true,
            lastSyncedAt: cached.lastSyncedAt,
          })
          return
        }
        throw new Error(
          "Device is offline. Connect to load shipments from your ShipSwift workspace.",
        )
      }

      await flushPendingMobileWrites()
      const { data: me } = await getMobileMe()
      if (epoch !== listEpochRef.current) return
      const previous = workspaceRef.current
      if (
        previous?.userId !== me.user.id ||
        previous.role !== me.user.staffRole ||
        previous.companyId !== me.activeCompanyId
      ) {
        clearSelection()
      }
      workspaceRef.current = {
        userId: me.user.id,
        role: me.user.staffRole,
        companyId: me.activeCompanyId,
      }
      await setLastWorkspace({ userId: me.user.id, companyId: me.activeCompanyId })

      const list = await getMobileShipments({ limit: 25 })
      if (epoch !== listEpochRef.current) return
      const syncedAt = new Date().toISOString()
      const cacheKey = buildScopedCacheKey(CACHE_KEY_PREFIX, {
        userId: me.user.id,
        companyId: me.activeCompanyId,
      })
      await writeCachedSnapshot(cacheKey, list.data, syncedAt)

      setState({
        kind: "ready",
        shipments: list.data,
        offline: false,
        lastSyncedAt: syncedAt,
      })
      setNextCursor(list.page.nextCursor)
      if (selectedShipmentIdRef.current) {
        await openShipmentDetail(selectedShipmentIdRef.current)
      }
    } catch (error) {
      if (epoch !== listEpochRef.current) return
      if (error instanceof ApiClientError && error.status === 401) {
        clearSelection()
        workspaceRef.current = null
        setState({ kind: "unauthenticated" })
      } else {
        setState({
          kind: "error",
          message: error instanceof Error ? error.message : "Unable to load shipments.",
        })
      }
    }
  }, [clearSelection, openShipmentDetail])

  const loadMoreShipments = useCallback(async () => {
    if (!nextCursor || loadingMore || state.kind !== "ready" || state.offline) return
    const epoch = listEpochRef.current
    const pageSeq = ++loadMoreSeqRef.current
    const cursorToLoad = nextCursor
    setLoadingMore(true)
    setDetailError(null)
    try {
      const response = await getMobileShipments({ cursor: cursorToLoad, limit: 25 })
      if (epoch !== listEpochRef.current || pageSeq !== loadMoreSeqRef.current) return
      setState((prev) => {
        if (prev.kind !== "ready") return prev
        const seen = new Set(prev.shipments.map((s) => s.id))
        const appended = response.data.filter((s) => !seen.has(s.id))
        return { ...prev, shipments: [...prev.shipments, ...appended] }
      })
      setNextCursor(response.page?.nextCursor ?? null)
    } catch (error) {
      if (epoch !== listEpochRef.current || pageSeq !== loadMoreSeqRef.current) return
      if (error instanceof ApiClientError && error.status === 401) {
        clearSelection()
        listEpochRef.current += 1
        workspaceRef.current = null
        setNextCursor(null)
        setState({ kind: "unauthenticated" })
        return
      }
      setDetailError(error instanceof Error ? error.message : "Unable to load older shipments.")
    } finally {
      if (pageSeq === loadMoreSeqRef.current) {
        setLoadingMore(false)
      }
    }
  }, [clearSelection, loadingMore, nextCursor, state])

  useEffect(() => {
    const appSub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void refreshShipmentsState()
      }
    })
    const netSub = Network.addNetworkStateListener((netState) => {
      if (netState.isConnected && netState.isInternetReachable !== false) {
        void refreshShipmentsState()
      }
    })
    return () => {
      appSub.remove()
      netSub.remove()
    }
  }, [refreshShipmentsState])

  useFocusEffect(
    useCallback(() => {
      void refreshShipmentsState()
      return () => {
        listEpochRef.current += 1
        setSelectedShipment(null)
        setState({ kind: "loading" })
        setLoadingMore(false)
        setDetailLoading(false)
      }
    }, [refreshShipmentsState]),
  )

  if (selectedShipment) {
    return (
      <ThemedView style={styles.container}>
        <SafeAreaView style={styles.safeArea}>
          <FlatList
            data={selectedShipment.events}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.listContent}
            ListHeaderComponent={
              <View style={styles.headerBlock}>
                <View style={styles.cardRow}>
                  <Button label="Back to shipments" variant="secondary" onPress={clearSelection} />
                  <Button
                    label="Refresh"
                    variant="secondary"
                    onPress={() => void refreshShipmentsState()}
                  />
                </View>
                {detailLoading ? <ActivityIndicator color={BrandPalette.navy} /> : null}
                {detailError ? (
                  <Card>
                    <ThemedText type="small" style={styles.errorText}>
                      {detailError}
                    </ThemedText>
                  </Card>
                ) : null}
                <Card>
                  <View style={styles.cardRow}>
                    <ThemedText type="smallBold">{selectedShipment.reference}</ThemedText>
                    <Badge
                      label={selectedShipment.status.replaceAll("_", " ")}
                      variant={statusVariant(selectedShipment.status)}
                    />
                  </View>
                  <ThemedText type="subtitle">
                    {`${selectedShipment.origin} -> ${selectedShipment.destination}`}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {selectedShipment.service}
                    {selectedShipment.carrierName ? ` · ${selectedShipment.carrierName}` : ""}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {`Next milestone: ${selectedShipment.nextMilestone ?? "Pending"}`}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {`Last update: ${formatDateTime(selectedShipment.lastMilestoneAt)}`}
                  </ThemedText>
                  {selectedShipment.pickups && selectedShipment.pickups.length > 0 ? (
                    <View style={styles.noteBox}>
                      <ThemedText type="smallBold">Pickup schedules</ThemedText>
                      {selectedShipment.pickups.map((pickup) => (
                        <ThemedText key={pickup.id} type="small" themeColor="textSecondary">
                          {`${pickup.reference} · ${formatDateTime(pickup.scheduledDate)} · ${pickup.windowLabel} (${pickup.timezone}) · ${pickup.status}`}
                        </ThemedText>
                      ))}
                    </View>
                  ) : null}
                  {selectedShipment.delivery ? (
                    <View style={styles.noteBox}>
                      <ThemedText type="smallBold">
                        {`Delivery: ${selectedShipment.delivery.outcome.replaceAll("_", " ")}`}
                      </ThemedText>
                      <ThemedText type="small" themeColor="textSecondary">
                        {`Received by ${selectedShipment.delivery.receivedByName} (${selectedShipment.delivery.observedPackages}/${selectedShipment.delivery.expectedPackages} pkg)`}
                      </ThemedText>
                    </View>
                  ) : null}
                </Card>
                <ThemedText type="smallBold">Milestone timeline</ThemedText>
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
                {item.notes ? <ThemedText type="small">{item.notes}</ThemedText> : null}
                <ThemedText type="small" themeColor="textSecondary">
                  {`Occurred ${formatDateTime(item.occurredAt)}`}
                </ThemedText>
              </Card>
            )}
          />
        </SafeAreaView>
      </ThemedView>
    )
  }

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        {state.kind === "loading" ? (
          <View style={styles.centered}>
            <ActivityIndicator color={BrandPalette.navy} />
            <ThemedText type="small" themeColor="textSecondary">
              Loading shipments...
            </ThemedText>
          </View>
        ) : state.kind === "unauthenticated" ? (
          <View style={styles.listContent}>
            <Card>
              <ThemedText type="subtitle">Sign in for workspace shipments</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                Open the Account tab to sign in, or use the Track tab for guest reference lookup
                without signing in.
              </ThemedText>
              <Button label="Track by reference" onPress={() => router.push("/tracking")} />
            </Card>
          </View>
        ) : state.kind === "error" ? (
          <View style={styles.listContent}>
            <Card>
              <ThemedText type="smallBold">Unable to load shipments</ThemedText>
              <ThemedText type="small" style={styles.errorText}>
                {state.message}
              </ThemedText>
              <Button label="Retry" onPress={() => void refreshShipmentsState()} />
            </Card>
          </View>
        ) : (
          <FlatList
            data={state.shipments}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.listContent}
            ListHeaderComponent={
              <View style={styles.headerBlock}>
                <View style={styles.cardRow}>
                  <ThemedText type="subtitle">Shipments</ThemedText>
                  <Button
                    label="Refresh"
                    variant="secondary"
                    onPress={() => void refreshShipmentsState()}
                  />
                </View>
                {state.offline ? (
                  <Card>
                    <ThemedText type="smallBold">Offline mode</ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {`Showing cached shipments. Last updated: ${formatDateTime(state.lastSyncedAt)}`}
                    </ThemedText>
                  </Card>
                ) : state.lastSyncedAt ? (
                  <ThemedText type="small" themeColor="textSecondary">
                    {`Last tracking update: ${formatDateTime(state.lastSyncedAt)}`}
                  </ThemedText>
                ) : null}
                {detailError ? (
                  <Card>
                    <ThemedText type="small" style={styles.errorText}>
                      {detailError}
                    </ThemedText>
                  </Card>
                ) : null}
              </View>
            }
            ListEmptyComponent={
              <Card>
                <ThemedText type="smallBold">No shipments yet</ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  Confirmed bookings create active shipments with live milestone updates.
                </ThemedText>
              </Card>
            }
            ListFooterComponent={
              nextCursor && !state.offline ? (
                <Button
                  label={loadingMore ? "Loading..." : "Load more shipments"}
                  variant="secondary"
                  disabled={loadingMore}
                  onPress={() => void loadMoreShipments()}
                />
              ) : undefined
            }
            renderItem={({ item }) => (
              <Pressable onPress={() => void openShipmentDetail(item.id)}>
                <Card>
                  <View style={styles.cardRow}>
                    <ThemedText type="smallBold">{item.reference}</ThemedText>
                    <Badge
                      label={item.status.replaceAll("_", " ")}
                      variant={statusVariant(item.status)}
                    />
                  </View>
                  <ThemedText type="default">{`${item.origin} -> ${item.destination}`}</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {`${item.service} · ${item.nextMilestone ?? "Pending update"}`}
                  </ThemedText>
                </Card>
              </Pressable>
            )}
          />
        )}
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
  centered: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    gap: Spacing.two,
  },
  listContent: {
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.four,
    paddingBottom: BottomTabInset + Spacing.four,
    gap: Spacing.three,
  },
  headerBlock: {
    gap: Spacing.two,
    marginBottom: Spacing.one,
  },
  cardRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: Spacing.two,
  },
  noteBox: {
    marginTop: Spacing.one,
    padding: Spacing.two,
    borderRadius: 6,
    backgroundColor: BrandPalette.surface,
    gap: 2,
  },
  errorText: {
    color: "#B91C1C",
  },
})
