import * as Network from "expo-network"
import { useLocalSearchParams } from "expo-router"
import { useCallback, useEffect, useState } from "react"
import { AppState, ScrollView, StyleSheet, View } from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"

import {
  type CloseCompanyValues,
  type DeleteAccountValues,
  type EnableTwoFactorValues,
  ForgotPasswordForm,
  type ForgotPasswordValues,
  InvitationForm,
  type InvitationValues,
  OnboardingCompanyForm,
  type OnboardingCompanyValues,
  RecoveryCodeForm,
  type RecoveryCodeValues,
  ResetPasswordForm,
  type ResetPasswordValues,
  SecurityActionsPanel,
  SignInForm,
  type SignInValues,
  SignUpForm,
  type SignUpValues,
  type TotpCodeValues,
  type TransferAdminValues,
  TwoFactorSetupForm,
  TwoFactorVerifyForm,
  VerifyEmailPanel,
} from "@/components/account-forms"
import { ThemedText } from "@/components/themed-text"
import { ThemedView } from "@/components/themed-view"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { BottomTabInset, MaxContentWidth, Spacing } from "@/constants/theme"
import {
  acceptMobileInvitation,
  ApiClientError,
  closeMobileCompany,
  createMobileCompany,
  declineMobileInvitation,
  flushPendingMobileWrites,
  getMobileCompanyMembers,
  getMobileMe,
  leaveMobileCompany,
  type MobileCompanyMember,
  type MobileMeResponse,
  requestMobileAccountDeletion,
  switchMobileActiveCompany,
  transferMobileCompanyAdmin,
} from "@/lib/api"
import { authClient } from "@/lib/auth-client"

type AccountPanel =
  | "signin"
  | "signup"
  | "verify_email"
  | "forgot"
  | "reset_password"
  | "twofactor_setup"
  | "twofactor_verify"
  | "backup_codes"
  | "recovery_code"
  | "onboarding"
  | "invitation"
  | "security"

function singleParam(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value
  return typeof raw === "string" ? raw.trim() : ""
}

export default function AccountScreen() {
  const params = useLocalSearchParams<{
    token?: string | string[]
    verifyToken?: string | string[]
    invite?: string | string[]
    error?: string | string[]
    error_description?: string | string[]
  }>()
  const tokenParam = singleParam(params.token)
  const verifyTokenParam = singleParam(params.verifyToken)
  const inviteParam = singleParam(params.invite)
  const deepLinkErrorParam = singleParam(params.error_description) || singleParam(params.error)
  const deepLinkSignature = `${tokenParam}|${verifyTokenParam}|${inviteParam}|${deepLinkErrorParam}`
  const [lastSeenDeepLinkSignature, setLastSeenDeepLinkSignature] = useState(deepLinkSignature)
  const [panel, setPanel] = useState<AccountPanel>(
    tokenParam.length > 0
      ? "reset_password"
      : verifyTokenParam.length > 0
        ? "verify_email"
        : inviteParam.length > 0
          ? "invitation"
          : "signin",
  )
  const [me, setMe] = useState<MobileMeResponse["data"] | null>(null)
  const [members, setMembers] = useState<readonly MobileCompanyMember[]>([])
  const [totpUri, setTotpUri] = useState<string | null>(null)
  const [backupCodes, setBackupCodes] = useState<string[]>([])
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(
    deepLinkErrorParam.length > 0 ? deepLinkErrorParam : null,
  )
  const [busy, setBusy] = useState(false)

  if (deepLinkSignature !== lastSeenDeepLinkSignature) {
    setLastSeenDeepLinkSignature(deepLinkSignature)
    if (deepLinkErrorParam.length > 0) {
      setErrorMessage(deepLinkErrorParam)
    }
    if (tokenParam.length > 0) {
      setPanel("reset_password")
    } else if (verifyTokenParam.length > 0) {
      setPanel("verify_email")
    } else if (inviteParam.length > 0) {
      setPanel("invitation")
    }
  }

  async function loadCompanyMembers(data: MobileMeResponse["data"]) {
    if (!data.activeCompanyId) {
      setMembers([])
      return
    }
    try {
      const membersRes = await getMobileCompanyMembers(data.activeCompanyId)
      setMembers(membersRes.data)
    } catch {
      setMembers([])
    }
  }

  const syncSession = useCallback(async () => {
    try {
      const res = await getMobileMe()
      setMe(res.data)
      if (!res.data.user.emailVerified) {
        setPanel("verify_email")
      } else if (res.data.assurance.requiresTwoFactorEnrollment) {
        setPanel("twofactor_setup")
      } else if (res.data.assurance.requiresTwoFactorChallenge) {
        setPanel("twofactor_verify")
      } else if (res.data.memberships.length === 0 && res.data.user.staffRole === "none") {
        setPanel("onboarding")
      } else {
        await loadCompanyMembers(res.data)
        setPanel("security")
      }
    } catch (err) {
      setMe(null)
      setMembers([])
      if (err instanceof ApiClientError && err.status === 401) {
        setErrorMessage("Your session expired. Sign in again to continue.")
        if (!tokenParam && !inviteParam && !verifyTokenParam) {
          setPanel("signin")
        }
      }
    }
  }, [inviteParam, tokenParam, verifyTokenParam])

  useEffect(() => {
    if (!verifyTokenParam) {
      return
    }
    let active = true
    void authClient
      .verifyEmail({ query: { token: verifyTokenParam } })
      .then(async (res) => {
        if (!active) return
        if (res.error) {
          setErrorMessage(res.error.message ?? "Email verification failed.")
          return
        }
        setStatusMessage("Email verified. Continuing workspace setup.")
        await syncSession()
      })
      .catch(() => {
        if (active) {
          setErrorMessage("Unable to verify email link.")
        }
      })
    return () => {
      active = false
    }
  }, [syncSession, verifyTokenParam])

  useEffect(() => {
    if (tokenParam.length > 0 || verifyTokenParam.length > 0) {
      return
    }
    let active = true
    void getMobileMe()
      .then(async (res) => {
        if (!active) {
          return
        }
        setMe(res.data)
        if (!res.data.user.emailVerified) {
          setPanel("verify_email")
        } else if (res.data.assurance.requiresTwoFactorEnrollment) {
          setPanel("twofactor_setup")
        } else if (res.data.assurance.requiresTwoFactorChallenge) {
          setPanel("twofactor_verify")
        } else if (inviteParam.length > 0) {
          setPanel("invitation")
        } else if (res.data.memberships.length === 0 && res.data.user.staffRole === "none") {
          setPanel("onboarding")
        } else {
          await loadCompanyMembers(res.data)
          if (active) {
            setPanel("security")
          }
        }
      })
      .catch((err) => {
        if (active) {
          setMe(null)
          setMembers([])
          if (err instanceof ApiClientError && err.status === 401) {
            setErrorMessage("Your session expired. Sign in again to continue.")
          }
        }
      })
    return () => {
      active = false
    }
  }, [inviteParam, tokenParam, verifyTokenParam])

  useEffect(() => {
    const appSub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void flushPendingMobileWrites().then(() => syncSession())
      }
    })
    const netSub = Network.addNetworkStateListener((netState) => {
      if (netState.isConnected && netState.isInternetReachable !== false) {
        void flushPendingMobileWrites().then(() => syncSession())
      }
    })
    return () => {
      appSub.remove()
      netSub.remove()
    }
  }, [syncSession])

  function clearMessages() {
    setStatusMessage(null)
    setErrorMessage(null)
  }

  async function handleSignIn(values: SignInValues) {
    clearMessages()
    const res = await authClient.signIn.email({
      email: values.email.trim(),
      password: values.password,
    })
    if (res.error) {
      setErrorMessage(res.error.message ?? "Sign in failed.")
      return
    }
    const data = res.data as { twoFactorRedirect?: boolean } | null
    if (data?.twoFactorRedirect) {
      setPanel("twofactor_verify")
      return
    }
    await syncSession()
  }

  async function handleSocialSignIn(provider: "google" | "apple") {
    clearMessages()
    const res = await authClient.signIn.social({
      provider,
      callbackURL: "/account",
    })
    if (res.error) {
      setErrorMessage(res.error.message ?? `Unable to start ${provider} sign-in.`)
    } else {
      await syncSession()
    }
  }

  async function handleSignUp(values: SignUpValues) {
    clearMessages()
    const res = await authClient.signUp.email({
      name: values.name.trim(),
      email: values.email.trim(),
      password: values.password,
    })
    if (res.error) {
      setErrorMessage(res.error.message ?? "Registration failed.")
      return
    }
    setStatusMessage("Account created. Check email if verification is required, then continue.")
    await syncSession()
  }

  async function handleForgotPassword(values: ForgotPasswordValues) {
    clearMessages()
    const res = await authClient.requestPasswordReset({
      email: values.email.trim(),
      redirectTo: "shipswift://account",
    })
    if (res.error) {
      setErrorMessage(res.error.message ?? "Unable to request password reset.")
      return
    }
    setStatusMessage("If an account exists for that email, a reset link was dispatched.")
  }

  async function handleCompletePasswordReset(values: ResetPasswordValues): Promise<boolean> {
    clearMessages()
    const res = await authClient.resetPassword({
      newPassword: values.newPassword,
      token: values.token.trim(),
    })
    if (res.error) {
      setErrorMessage(res.error.message ?? "Unable to reset password.")
      return false
    }
    setPanel("signin")
    setStatusMessage("Password updated. Sign in with your new password.")
    return true
  }

  async function handleEnableTwoFactor(values: EnableTwoFactorValues) {
    clearMessages()
    const res = await authClient.twoFactor.enable({
      ...(values.password ? { password: values.password } : {}),
      issuer: "ShipSwift",
    })
    if (res.error || !res.data) {
      setErrorMessage(res.error?.message ?? "Unable to initialize 2FA.")
      return
    }
    const payload = res.data as { totpURI?: string; backupCodes?: string[] }
    setTotpUri(payload.totpURI ?? null)
    setBackupCodes(payload.backupCodes ?? [])
  }

  async function handleVerifyTotp(values: TotpCodeValues): Promise<boolean> {
    clearMessages()
    const res = await authClient.twoFactor.verifyTotp({ code: values.code.trim() })
    if (res.error) {
      setErrorMessage(res.error.message ?? "Invalid 6-digit code.")
      return false
    }
    if (backupCodes.length > 0) {
      setPanel("backup_codes")
    } else {
      await syncSession()
    }
    return true
  }

  async function handleVerifyBackupCode(values: RecoveryCodeValues): Promise<boolean> {
    clearMessages()
    const res = await authClient.twoFactor.verifyBackupCode({ code: values.code.trim() })
    if (res.error) {
      setErrorMessage(res.error.message ?? "Invalid recovery code.")
      return false
    }
    await syncSession()
    return true
  }

  async function handleOnboardCompany(values: OnboardingCompanyValues): Promise<boolean> {
    clearMessages()
    try {
      await createMobileCompany({
        name: values.name.trim(),
        country: values.country.trim(),
        defaultService: "Ocean freight",
      })
      setStatusMessage("Company created cleanly.")
      await syncSession()
      return true
    } catch (err) {
      setErrorMessage(err instanceof ApiClientError ? err.message : "Company onboarding failed.")
      return false
    }
  }

  async function handleInvitation(
    action: "accept" | "decline",
    values: InvitationValues,
  ): Promise<boolean> {
    clearMessages()
    try {
      if (action === "accept") {
        await acceptMobileInvitation(values.token.trim())
        setStatusMessage("Joined company workspace.")
      } else {
        await declineMobileInvitation(values.token.trim())
        setStatusMessage("Invitation declined.")
      }
      await syncSession()
      return true
    } catch (err) {
      setErrorMessage(err instanceof ApiClientError ? err.message : "Invitation action failed.")
      return false
    }
  }

  async function handleTransferAdmin(values: TransferAdminValues): Promise<boolean> {
    if (!me?.activeCompanyId) {
      setErrorMessage("Select an active company before transferring administrator ownership.")
      return false
    }
    clearMessages()
    try {
      const res = await transferMobileCompanyAdmin(me.activeCompanyId, {
        toMemberId: values.toMemberId,
        ...(values.currentPassword ? { currentPassword: values.currentPassword } : {}),
        ...(values.totpCode?.trim() ? { totpCode: values.totpCode.trim() } : {}),
      })
      setMembers(res.data)
      setStatusMessage("Company administrator ownership transferred.")
      await syncSession()
      return true
    } catch (err) {
      setErrorMessage(err instanceof ApiClientError ? err.message : "Admin transfer failed.")
      return false
    }
  }

  async function handleDeleteAccount(values: DeleteAccountValues): Promise<boolean> {
    clearMessages()
    try {
      await requestMobileAccountDeletion({
        confirmEmail: values.confirmEmail.trim(),
        currentPassword: values.currentPassword || undefined,
        totpCode: values.totpCode?.trim() || undefined,
      })
      await authClient.signOut().catch(() => {})
      setMe(null)
      setMembers([])
      setPanel("signin")
      setStatusMessage("Account deleted and mobile sessions revoked.")
      return true
    } catch (err) {
      setErrorMessage(err instanceof ApiClientError ? err.message : "Deletion blocked or failed.")
      return false
    }
  }

  async function handleCloseActiveCompany(values: CloseCompanyValues): Promise<boolean> {
    if (!me?.activeCompanyId) {
      setErrorMessage("Select an active company before closing it.")
      return false
    }
    clearMessages()
    try {
      await closeMobileCompany(me.activeCompanyId, {
        confirmCompanyName: values.confirmCompanyName.trim(),
        ...(values.reason?.trim() ? { reason: values.reason.trim() } : {}),
        ...(values.currentPassword ? { currentPassword: values.currentPassword } : {}),
        ...(values.totpCode?.trim() ? { totpCode: values.totpCode.trim() } : {}),
      })
      setStatusMessage("Company workspace closed.")
      await syncSession()
      return true
    } catch (err) {
      setErrorMessage(err instanceof ApiClientError ? err.message : "Unable to close company.")
      return false
    }
  }

  async function handleSendVerificationEmail(email: string) {
    clearMessages()
    setBusy(true)
    try {
      const res = await authClient.sendVerificationEmail({
        email,
        callbackURL: "shipswift://account",
      })
      if (res.error) {
        setErrorMessage(res.error.message ?? "Unable to resend verification email.")
        return
      }
      setStatusMessage("Verification email sent. Check your inbox for the confirmation link.")
    } finally {
      setBusy(false)
    }
  }

  async function handleRegenerateBackupCodes(password: string) {
    clearMessages()
    setBusy(true)
    try {
      const res = await authClient.twoFactor.generateBackupCodes({ password })
      if (res.error) {
        setErrorMessage(res.error.message ?? "Unable to regenerate backup codes.")
        return
      }
      const payload = res.data as { backupCodes?: string[] } | null
      setBackupCodes(payload?.backupCodes ?? [])
      setPanel("backup_codes")
      setStatusMessage("New backup recovery codes generated. Save them offline.")
    } finally {
      setBusy(false)
    }
  }

  async function handleDisableTwoFactor(password: string) {
    clearMessages()
    setBusy(true)
    try {
      const res = await authClient.twoFactor.disable({ password })
      if (res.error) {
        setErrorMessage(res.error.message ?? "Unable to disable 2FA.")
        return
      }
      setTotpUri(null)
      setBackupCodes([])
      setStatusMessage("Two-factor authentication disabled.")
      await syncSession()
    } finally {
      setBusy(false)
    }
  }

  async function handleRevokeOtherSessions() {
    clearMessages()
    setBusy(true)
    try {
      const res = await authClient.revokeOtherSessions()
      if (res.error) {
        setErrorMessage(res.error.message ?? "Unable to revoke other sessions.")
        return
      }
      setStatusMessage("Signed out of all other devices.")
    } finally {
      setBusy(false)
    }
  }

  async function handleLeaveActiveCompany() {
    if (!me?.activeCompanyId) {
      return
    }
    clearMessages()
    setBusy(true)
    try {
      await leaveMobileCompany(me.activeCompanyId)
      setStatusMessage("Left active company.")
      await syncSession()
    } catch (err) {
      setErrorMessage(err instanceof ApiClientError ? err.message : "Unable to leave company.")
    } finally {
      setBusy(false)
    }
  }

  async function handleSwitchActiveCompany(companyId: string, companyName: string) {
    clearMessages()
    setBusy(true)
    try {
      await switchMobileActiveCompany(companyId)
      await syncSession()
      setStatusMessage(`Active company switched to ${companyName}.`)
    } catch (err) {
      setErrorMessage(err instanceof ApiClientError ? err.message : "Unable to switch company.")
    } finally {
      setBusy(false)
    }
  }

  async function handleSignOut() {
    await authClient.signOut().catch(() => {})
    setMe(null)
    setMembers([])
    setPanel("signin")
    setStatusMessage("Signed out safely.")
  }

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <View style={styles.headerRow}>
            <Badge label={me ? "Authenticated" : "Guest"} />
            <ThemedText type="title">Account & Security</ThemedText>
          </View>

          <View style={styles.chipRow}>
            {(
              [
                ["signin", "Sign In"],
                ["signup", "Sign Up"],
                ["verify_email", "Verify Email"],
                ["forgot", "Reset"],
                ["reset_password", "New Pass"],
                ["twofactor_setup", "2FA Setup"],
                ["twofactor_verify", "2FA Code"],
                ["recovery_code", "Recovery"],
                ["onboarding", "Onboarding"],
                ["invitation", "Invitation"],
                ["security", "Security"],
              ] as const
            ).map(([key, label]) => (
              <Button
                key={key}
                label={label}
                variant={panel === key ? "primary" : "outline"}
                onPress={() => {
                  clearMessages()
                  setPanel(key)
                }}
              />
            ))}
          </View>

          {statusMessage ? (
            <Card>
              <ThemedText type="smallBold">{statusMessage}</ThemedText>
            </Card>
          ) : null}

          {errorMessage ? (
            <Card>
              <ThemedText type="smallBold" style={styles.errorText}>
                {errorMessage}
              </ThemedText>
            </Card>
          ) : null}

          {panel === "signin" ? (
            <SignInForm onSubmit={handleSignIn} onSocialSignIn={handleSocialSignIn} />
          ) : null}

          {panel === "signup" ? <SignUpForm onSubmit={handleSignUp} /> : null}

          {panel === "verify_email" ? (
            <VerifyEmailPanel
              email={me?.user.email ?? null}
              emailVerified={Boolean(me?.user.emailVerified)}
              busy={busy}
              onResend={handleSendVerificationEmail}
              onRefresh={syncSession}
            />
          ) : null}

          {panel === "forgot" ? (
            <ForgotPasswordForm
              onSubmit={handleForgotPassword}
              onHaveToken={() => {
                clearMessages()
                setPanel("reset_password")
              }}
            />
          ) : null}

          {panel === "reset_password" ? (
            <ResetPasswordForm
              key={tokenParam || "manual"}
              initialToken={tokenParam}
              onSubmit={handleCompletePasswordReset}
            />
          ) : null}

          {panel === "twofactor_setup" ? (
            <TwoFactorSetupForm
              totpUri={totpUri}
              onEnable={handleEnableTwoFactor}
              onVerify={handleVerifyTotp}
            />
          ) : null}

          {panel === "twofactor_verify" ? (
            <TwoFactorVerifyForm onSubmit={handleVerifyTotp} />
          ) : null}

          {panel === "backup_codes" ? (
            <Card style={styles.card}>
              <ThemedText type="subtitle">Backup recovery codes</ThemedText>
              {backupCodes.map((code) => (
                <ThemedText key={code} type="code" selectable>
                  {code}
                </ThemedText>
              ))}
              <Button label="Continue" onPress={() => void syncSession()} />
            </Card>
          ) : null}

          {panel === "recovery_code" ? (
            <RecoveryCodeForm onSubmit={handleVerifyBackupCode} />
          ) : null}

          {panel === "onboarding" ? (
            <OnboardingCompanyForm onSubmit={handleOnboardCompany} />
          ) : null}

          {panel === "invitation" ? (
            <InvitationForm
              key={inviteParam || "manual"}
              initialToken={inviteParam}
              onAccept={(values) => handleInvitation("accept", values)}
              onDecline={(values) => handleInvitation("decline", values)}
            />
          ) : null}

          {panel === "security" ? (
            <SecurityActionsPanel
              me={me}
              members={members}
              busy={busy}
              onSwitchCompany={handleSwitchActiveCompany}
              onLeaveCompany={handleLeaveActiveCompany}
              onCloseCompany={handleCloseActiveCompany}
              onTransferAdmin={handleTransferAdmin}
              onRegenerateBackupCodes={handleRegenerateBackupCodes}
              onDisableTwoFactor={handleDisableTwoFactor}
              onRevokeOtherSessions={handleRevokeOtherSessions}
              onDeleteAccount={handleDeleteAccount}
              onSignOut={handleSignOut}
            />
          ) : null}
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
  headerRow: { gap: Spacing.two },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.two },
  card: { gap: Spacing.three },
  errorText: { color: "#b91c1c" },
})
