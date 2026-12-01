import { useFocusEffect } from "expo-router"
import { useCallback, useRef, useState } from "react"
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"

import { ThemedText } from "@/components/themed-text"
import { ThemedView } from "@/components/themed-view"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { BottomTabInset, BrandPalette, MaxContentWidth, Spacing } from "@/constants/theme"
import {
  ApiClientError,
  getMobileMe,
  getMobileQuoteDetail,
  getMobileQuotes,
  isNetworkOnline,
  type MobileQuote,
} from "@/lib/api"

type QuotesViewState =
  | { readonly kind: "loading" }
  | { readonly kind: "unauthenticated" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly quotes: readonly MobileQuote[] }

function formatMinorMoney(currency: string, minor: number): string {
  return `${currency.toUpperCase()} ${(minor / 100).toFixed(2)}`
}

function statusBadgeVariant(status: string): "accent" | "neutral" {
  return status === "quoted" || status === "accepted" ? "accent" : "neutral"
}

export default function QuotesScreen() {
  const [state, setState] = useState<QuotesViewState>({ kind: "loading" })
  const [selectedQuote, setSelectedQuote] = useState<MobileQuote | null>(null)
  const selectedQuoteIdRef = useRef<string | null>(null)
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
    selectedQuoteIdRef.current = null
    setSelectedQuote(null)
    setDetailLoading(false)
    setDetailError(null)
  }, [])

  const openQuoteDetail = useCallback(
    async (quoteId: string) => {
      const epoch = listEpochRef.current
      const seq = ++detailSeqRef.current
      const isCurrent = () => epoch === listEpochRef.current && seq === detailSeqRef.current
      selectedQuoteIdRef.current = quoteId
      setDetailError(null)
      setDetailLoading(true)
      try {
        const { data } = await getMobileQuoteDetail(quoteId)
        if (!isCurrent()) return
        const workspace = workspaceRef.current
        if (!workspace || (workspace.role === "none" && workspace.companyId !== data.companyId)) {
          clearSelection()
          return
        }
        setSelectedQuote(data)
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
        setDetailError(error instanceof Error ? error.message : "Unable to load quote details.")
      } finally {
        if (isCurrent()) setDetailLoading(false)
      }
    },
    [clearSelection],
  )

  const refreshQuotesState = useCallback(async () => {
    const epoch = ++listEpochRef.current
    setSelectedQuote(null)
    setNextCursor(null)
    setLoadingMore(false)
    setDetailLoading(false)
    setDetailError(null)
    setState({ kind: "loading" })

    try {
      if (!(await isNetworkOnline())) {
        throw new Error("Device is offline. Connect to load quotes from your ShipSwift workspace.")
      }
      if (epoch !== listEpochRef.current) return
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
      const list = await getMobileQuotes({
        companyId: me.user.staffRole === "none" ? me.activeCompanyId : null,
      })
      if (epoch !== listEpochRef.current) return
      setState({ kind: "ready", quotes: list.data })
      setNextCursor(list.page.nextCursor)
      if (selectedQuoteIdRef.current) await openQuoteDetail(selectedQuoteIdRef.current)
    } catch (error) {
      if (epoch !== listEpochRef.current) return
      if (error instanceof ApiClientError && error.status === 401) {
        clearSelection()
        workspaceRef.current = null
        setState({ kind: "unauthenticated" })
      } else {
        setState({
          kind: "error",
          message: error instanceof Error ? error.message : "Unable to load quotes.",
        })
      }
    }
  }, [clearSelection, openQuoteDetail])

  const loadMoreQuotes = useCallback(async () => {
    if (!nextCursor || loadingMore || state.kind !== "ready") return
    const epoch = listEpochRef.current
    const pageSeq = ++loadMoreSeqRef.current
    const cursorToLoad = nextCursor
    setLoadingMore(true)
    setDetailError(null)
    try {
      const workspace = workspaceRef.current
      const response = await getMobileQuotes({
        companyId: workspace?.role === "none" ? workspace.companyId : null,
        cursor: cursorToLoad,
      })
      if (epoch !== listEpochRef.current || pageSeq !== loadMoreSeqRef.current) return
      setState((prev) => {
        if (prev.kind !== "ready") return prev
        const seen = new Set(prev.quotes.map((q) => q.id))
        const appended = response.data.filter((q) => !seen.has(q.id))
        return { kind: "ready", quotes: [...prev.quotes, ...appended] }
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
      setDetailError(error instanceof Error ? error.message : "Unable to load older quotes.")
    } finally {
      if (pageSeq === loadMoreSeqRef.current) {
        setLoadingMore(false)
      }
    }
  }, [clearSelection, loadingMore, nextCursor, state.kind])

  useFocusEffect(
    useCallback(() => {
      void refreshQuotesState()
      return () => {
        listEpochRef.current += 1
        setSelectedQuote(null)
        setState({ kind: "loading" })
        setLoadingMore(false)
        setDetailLoading(false)
      }
    }, [refreshQuotesState]),
  )

  if (selectedQuote) {
    const activeVersion =
      selectedQuote.versions.find((v) => v.status === "accepted") ??
      selectedQuote.versions.find((v) => v.status === "issued") ??
      selectedQuote.versions[0] ??
      null
    const cargo = selectedQuote.cargoItems[0] ?? null

    return (
      <ThemedView style={styles.container}>
        <SafeAreaView style={styles.safeArea}>
          <FlatList
            data={activeVersion ? activeVersion.chargeLines : []}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.listContent}
            ListHeaderComponent={
              <View style={styles.headerBlock}>
                <View style={styles.cardRow}>
                  <Button label="Back to quotes" variant="secondary" onPress={clearSelection} />
                  <Button
                    label="Refresh"
                    variant="secondary"
                    onPress={() => void refreshQuotesState()}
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
                    <ThemedText type="smallBold">{selectedQuote.reference}</ThemedText>
                    <Badge
                      label={selectedQuote.status.replace("_", " ")}
                      variant={statusBadgeVariant(selectedQuote.status)}
                    />
                  </View>
                  <ThemedText type="subtitle">
                    {`${selectedQuote.origin} -> ${selectedQuote.destination}`}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {selectedQuote.service}
                  </ThemedText>
                  {selectedQuote.booking ? (
                    <View style={styles.noteBox}>
                      <ThemedText type="smallBold">
                        {`Booking request: ${selectedQuote.booking.reference}`}
                      </ThemedText>
                      <ThemedText type="small" themeColor="textSecondary">
                        {`Status: ${selectedQuote.booking.status.replaceAll("_", " ")}`}
                      </ThemedText>
                    </View>
                  ) : null}
                  {cargo ? (
                    <ThemedText type="small" themeColor="textSecondary">
                      {`${cargo.goodsDescription} · ${cargo.packageCount} pkg · ${cargo.grossWeightKg} ${cargo.weightUnit}`}
                    </ThemedText>
                  ) : null}
                </Card>

                {activeVersion ? (
                  <Card>
                    <View style={styles.cardRow}>
                      <ThemedText type="smallBold">
                        {`Offer v${activeVersion.versionNumber}`}
                      </ThemedText>
                      <ThemedText type="smallBold">
                        {formatMinorMoney(activeVersion.currency, activeVersion.totalAmountMinor)}
                      </ThemedText>
                    </View>
                    <ThemedText type="small" themeColor="textSecondary">
                      {`Valid until ${activeVersion.validUntil.slice(0, 10)} · Read-only mobile inspection`}
                    </ThemedText>
                    {activeVersion.customerNote ? (
                      <ThemedText type="small">{activeVersion.customerNote}</ThemedText>
                    ) : null}
                  </Card>
                ) : (
                  <Card>
                    <ThemedText type="small" themeColor="textSecondary">
                      No commercial quote offer has been issued yet.
                    </ThemedText>
                  </Card>
                )}
              </View>
            }
            renderItem={({ item }) => (
              <Card>
                <View style={styles.cardRow}>
                  <ThemedText type="smallBold">{item.label}</ThemedText>
                  <ThemedText type="smallBold">
                    {formatMinorMoney(activeVersion?.currency ?? "USD", item.amountMinor)}
                  </ThemedText>
                </View>
                <ThemedText type="small" themeColor="textSecondary">
                  {item.category}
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
        <FlatList
          data={state.kind === "ready" ? state.quotes : []}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={
            <View style={styles.headerBlock}>
              <View style={styles.cardRow}>
                <ThemedText type="subtitle">Quotes</ThemedText>
                <Button
                  label="Refresh"
                  variant="secondary"
                  onPress={() => void refreshQuotesState()}
                />
              </View>
              <ThemedText type="small" themeColor="textSecondary">
                Read-only view of your active company quote requests and issued offers. Accept or
                edit quotes from the web workspace.
              </ThemedText>
              {detailLoading ? <ActivityIndicator color={BrandPalette.navy} /> : null}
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
            state.kind === "loading" ? (
              <Card>
                <ActivityIndicator color={BrandPalette.navy} />
                <ThemedText type="small" themeColor="textSecondary">
                  Loading quotes...
                </ThemedText>
              </Card>
            ) : state.kind === "unauthenticated" ? (
              <Card>
                <ThemedText type="smallBold">Sign in required</ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  Sign in on the Account tab to view quotes for your company workspace.
                </ThemedText>
              </Card>
            ) : state.kind === "error" ? (
              <Card>
                <ThemedText type="smallBold">Unable to load quotes</ThemedText>
                <ThemedText type="small" style={styles.errorText}>
                  {state.message}
                </ThemedText>
              </Card>
            ) : (
              <Card>
                <ThemedText type="smallBold">No quotes yet</ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  Submitted quote requests from your company will appear here automatically.
                </ThemedText>
              </Card>
            )
          }
          renderItem={({ item }) => {
            const latestOffer =
              item.versions.find((v) => v.status === "accepted") ??
              item.versions.find((v) => v.status === "issued") ??
              item.versions[0] ??
              null

            return (
              <Pressable onPress={() => void openQuoteDetail(item.id)}>
                <Card>
                  <View style={styles.cardRow}>
                    <ThemedText type="smallBold">{item.reference}</ThemedText>
                    <Badge
                      label={item.status.replace("_", " ")}
                      variant={statusBadgeVariant(item.status)}
                    />
                  </View>
                  <ThemedText type="default">{`${item.origin} -> ${item.destination}`}</ThemedText>
                  <View style={styles.cardRow}>
                    <ThemedText type="small" themeColor="textSecondary">
                      {item.service}
                    </ThemedText>
                    {latestOffer ? (
                      <ThemedText type="smallBold">
                        {formatMinorMoney(latestOffer.currency, latestOffer.totalAmountMinor)}
                      </ThemedText>
                    ) : null}
                  </View>
                </Card>
              </Pressable>
            )
          }}
          ListFooterComponent={
            state.kind === "ready" && nextCursor ? (
              <Button
                label={loadingMore ? "Loading older quotes..." : "Load more quotes"}
                variant="secondary"
                disabled={loadingMore}
                onPress={() => void loadMoreQuotes()}
              />
            ) : undefined
          }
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
    borderRadius: Spacing.two,
    backgroundColor: "#FFFBEB",
  },
  errorText: {
    color: "#B91C1C",
  },
})
