import * as Network from "expo-network"
import { router, useFocusEffect } from "expo-router"
import { useCallback, useEffect, useState } from "react"
import { AppState, ScrollView, StyleSheet, View } from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"

import { HintRow } from "@/components/hint-row"
import { ThemedText } from "@/components/themed-text"
import { ThemedView } from "@/components/themed-view"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { BottomTabInset, BrandPalette, MaxContentWidth, Spacing } from "@/constants/theme"
import {
  API_BASE_URL,
  ApiClientError,
  flushPendingMobileWrites,
  getApiHealth,
  getMobileMe,
  isNetworkOnline,
  type MobileMeResponse,
  switchMobileActiveCompany,
} from "@/lib/api"
import { setLastWorkspace } from "@/lib/offline-cache"
import { listPendingWrites } from "@/lib/offline-queue"

type SessionViewState =
  | { readonly kind: "loading" }
  | { readonly kind: "unauthenticated"; readonly expired: boolean }
  | { readonly kind: "authenticated"; readonly data: MobileMeResponse["data"] }
  | { readonly kind: "error"; readonly message: string }

export default function HomeScreen() {
  const [online, setOnline] = useState(true)
  const [sessionState, setSessionState] = useState<SessionViewState>({ kind: "loading" })
  const [healthLabel, setHealthLabel] = useState("Not checked")
  const [companySwitchFeedback, setCompanySwitchFeedback] = useState<string | null>(null)
  const [switchingCompanyId, setSwitchingCompanyId] = useState<string | null>(null)
  const [pendingWritesCount, setPendingWritesCount] = useState(0)

  const refreshWorkspace = useCallback(async () => {
    const reachable = await isNetworkOnline()
    setOnline(reachable)
    if (!reachable) {
      const pending = await listPendingWrites()
      setPendingWritesCount(pending.length)
      setSessionState({
        kind: "error",
        message: "Device is offline. Reconnect to refresh session.",
      })
      return
    }

    try {
      await flushPendingMobileWrites()
      const pendingAfterFlush = await listPendingWrites()
      setPendingWritesCount(pendingAfterFlush.length)
      const me = await getMobileMe()
      await setLastWorkspace({
        userId: me.data.user.id,
        companyId: me.data.activeCompanyId,
      })
      setSessionState({ kind: "authenticated", data: me.data })
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        setSessionState({ kind: "unauthenticated", expired: true })
        return
      }
      setSessionState({
        kind: "error",
        message: error instanceof Error ? error.message : "Unable to load account context.",
      })
    }
  }, [])

  useEffect(() => {
    const appSub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void refreshWorkspace()
      }
    })
    const netSub = Network.addNetworkStateListener((netState) => {
      const reachable = Boolean(netState.isConnected && netState.isInternetReachable !== false)
      setOnline(reachable)
      if (reachable) {
        void refreshWorkspace()
      }
    })
    return () => {
      appSub.remove()
      netSub.remove()
    }
  }, [refreshWorkspace])

  useFocusEffect(
    useCallback(() => {
      let active = true
      void isNetworkOnline().then(async (reachable) => {
        if (!active) {
          return
        }
        setOnline(reachable)
        if (!reachable) {
          const pending = await listPendingWrites()
          if (active) setPendingWritesCount(pending.length)
          setSessionState({
            kind: "error",
            message: "Device is offline. Reconnect to refresh session.",
          })
          return
        }
        try {
          await flushPendingMobileWrites()
          const pendingAfterFlush = await listPendingWrites()
          if (active) setPendingWritesCount(pendingAfterFlush.length)
          const me = await getMobileMe()
          await setLastWorkspace({
            userId: me.data.user.id,
            companyId: me.data.activeCompanyId,
          })
          if (active) {
            setSessionState({ kind: "authenticated", data: me.data })
          }
        } catch (error) {
          if (!active) {
            return
          }
          if (error instanceof ApiClientError && error.status === 401) {
            setSessionState({ kind: "unauthenticated", expired: true })
            return
          }
          setSessionState({
            kind: "error",
            message: error instanceof Error ? error.message : "Unable to load account context.",
          })
        }
      })
      return () => {
        active = false
      }
    }, []),
  )

  async function handleCheckHealth() {
    setHealthLabel("Checking...")
    try {
      const res = await getApiHealth()
      setHealthLabel(`OK (${res.data.timestamp})`)
    } catch (error) {
      setHealthLabel(error instanceof Error ? error.message : "Health check failed")
    }
  }

  async function handleSwitchCompany(companyId: string, companyName: string) {
    setCompanySwitchFeedback(null)
    setSwitchingCompanyId(companyId)
    try {
      await switchMobileActiveCompany(companyId)
      await refreshWorkspace()
      setCompanySwitchFeedback(`Active company switched to ${companyName}.`)
    } catch (error) {
      setCompanySwitchFeedback(
        error instanceof ApiClientError ? error.message : "Unable to switch active company.",
      )
    } finally {
      setSwitchingCompanyId(null)
    }
  }

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <Card variant="navy" style={styles.heroCard}>
            <Badge label={online ? "R1 Connected Workspace" : "Offline"} />
            <ThemedText type="title" style={styles.heroTitle}>
              ShipSwift Mobile
            </ThemedText>
            <ThemedText type="small" style={styles.heroSubtitle}>
              Shared Better Auth identity, authenticator 2FA, company selection, and invitation
              onboarding.
            </ThemedText>
          </Card>

          <Card style={styles.infoCard}>
            <HintRow title="API Host" hint={<ThemedText type="code">{API_BASE_URL}</ThemedText>} />
            <HintRow
              title="Connectivity"
              hint={
                <ThemedText type="small">
                  {online
                    ? pendingWritesCount > 0
                      ? `Online (${pendingWritesCount} queued)`
                      : "Online"
                    : pendingWritesCount > 0
                      ? `Offline (${pendingWritesCount} queued)`
                      : "Offline"}
                </ThemedText>
              }
            />
            <HintRow
              title="API Health"
              hint={<ThemedText type="small">{healthLabel}</ThemedText>}
            />
          </Card>

          {sessionState.kind === "authenticated" ? (
            <Card style={styles.infoCard}>
              <ThemedText type="smallBold">{sessionState.data.user.name}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {sessionState.data.user.email} · 2FA:{" "}
                {sessionState.data.user.twoFactorEnabled ? "Enabled" : "Off"}
              </ThemedText>

              {sessionState.data.assurance.requiresTwoFactorEnrollment ||
              sessionState.data.assurance.requiresTwoFactorChallenge ? (
                <View style={styles.banner}>
                  <ThemedText type="smallBold">Two-factor verification required</ThemedText>
                  <Button
                    label="Complete 2FA Verification"
                    onPress={() => router.push("/account")}
                  />
                </View>
              ) : null}

              {sessionState.data.memberships.length > 0 ? (
                <View style={styles.companyList}>
                  <ThemedText type="smallBold">Your companies</ThemedText>
                  {sessionState.data.memberships.map((membership) => {
                    const isActive = membership.companyId === sessionState.data.activeCompanyId
                    const isSwitching = switchingCompanyId === membership.companyId
                    return (
                      <Button
                        key={membership.companyId}
                        variant={isActive ? "primary" : "outline"}
                        label={
                          isSwitching
                            ? `Switching to ${membership.companyName}...`
                            : `${membership.companyName}${isActive ? " (Active)" : ""}`
                        }
                        onPress={() =>
                          void handleSwitchCompany(membership.companyId, membership.companyName)
                        }
                      />
                    )
                  })}
                  {companySwitchFeedback ? (
                    <ThemedText type="small" themeColor="textSecondary">
                      {companySwitchFeedback}
                    </ThemedText>
                  ) : null}
                </View>
              ) : (
                <Button label="Start Company Onboarding" onPress={() => router.push("/account")} />
              )}
            </Card>
          ) : (
            <Card style={styles.infoCard}>
              <ThemedText type="smallBold">
                {sessionState.kind === "unauthenticated" && sessionState.expired
                  ? "Sign in or restore your session"
                  : sessionState.kind === "error"
                    ? sessionState.message
                    : "Checking session..."}
              </ThemedText>
              <Button label="Sign In / Manage Account" onPress={() => router.push("/account")} />
            </Card>
          )}

          <View style={styles.actions}>
            <Button
              label="Refresh Session"
              variant="secondary"
              onPress={() => void refreshWorkspace()}
            />
            <Button
              label="Check API Health"
              variant="outline"
              onPress={() => void handleCheckHealth()}
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  safeArea: { flex: 1, alignItems: "center" },
  scrollContent: {
    width: "100%",
    maxWidth: MaxContentWidth,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.five,
    paddingBottom: BottomTabInset + Spacing.five,
    gap: Spacing.four,
  },
  heroCard: { gap: Spacing.two },
  heroTitle: { color: BrandPalette.white },
  heroSubtitle: { color: BrandPalette.mutedDark, lineHeight: 20 },
  infoCard: { gap: Spacing.three },
  banner: { gap: Spacing.two, paddingTop: Spacing.two },
  companyList: { gap: Spacing.two, paddingTop: Spacing.two },
  actions: { gap: Spacing.two },
})
