import { useLocalSearchParams } from "expo-router"
import { useEffect, useState } from "react"
import { ScrollView, StyleSheet, TextInput, View } from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"

import { ThemedText } from "@/components/themed-text"
import { ThemedView } from "@/components/themed-view"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { BottomTabInset, BrandPalette, MaxContentWidth, Radii, Spacing } from "@/constants/theme"
import {
  acceptMobileInvitation,
  ApiClientError,
  createMobileCompany,
  declineMobileInvitation,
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
  | "forgot"
  | "reset_password"
  | "twofactor_setup"
  | "twofactor_verify"
  | "backup_codes"
  | "recovery_code"
  | "onboarding"
  | "invitation"
  | "security"

export default function AccountScreen() {
  const params = useLocalSearchParams<{ token?: string | string[] }>()
  const rawTokenParam = Array.isArray(params.token) ? params.token[0] : params.token
  const tokenParam = typeof rawTokenParam === "string" ? rawTokenParam.trim() : ""
  const [lastSeenTokenParam, setLastSeenTokenParam] = useState(tokenParam)
  const [panel, setPanel] = useState<AccountPanel>(
    tokenParam.length > 0 ? "reset_password" : "signin",
  )
  const [me, setMe] = useState<MobileMeResponse["data"] | null>(null)
  const [members, setMembers] = useState<readonly MobileCompanyMember[]>([])
  const [selectedTransferMemberId, setSelectedTransferMemberId] = useState<string>("")
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [resetToken, setResetToken] = useState(tokenParam)

  if (tokenParam.length > 0 && tokenParam !== lastSeenTokenParam) {
    setLastSeenTokenParam(tokenParam)
    setResetToken(tokenParam)
    setPanel("reset_password")
  }
  const [resetNewPassword, setResetNewPassword] = useState("")
  const [resetConfirmPassword, setResetConfirmPassword] = useState("")
  const [reverifyPassword, setReverifyPassword] = useState("")
  const [reverifyTotpCode, setReverifyTotpCode] = useState("")
  const [totpCode, setTotpCode] = useState("")
  const [recoveryCode, setRecoveryCode] = useState("")
  const [totpUri, setTotpUri] = useState<string | null>(null)
  const [backupCodes, setBackupCodes] = useState<string[]>([])
  const [companyName, setCompanyName] = useState("")
  const [companyCountry, setCompanyCountry] = useState("")
  const [inviteToken, setInviteToken] = useState("")
  const [deleteEmailConfirm, setDeleteEmailConfirm] = useState("")
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function loadCompanyMembers(data: MobileMeResponse["data"]) {
    if (!data.activeCompanyId) {
      setMembers([])
      setSelectedTransferMemberId("")
      return
    }
    try {
      const membersRes = await getMobileCompanyMembers(data.activeCompanyId)
      const candidates = membersRes.data.filter((m) => m.userId !== data.user.id)
      setMembers(membersRes.data)
      setSelectedTransferMemberId(candidates[0]?.id ?? "")
    } catch {
      setMembers([])
      setSelectedTransferMemberId("")
    }
  }

  async function syncSession() {
    try {
      const res = await getMobileMe()
      setMe(res.data)
      if (res.data.assurance.requiresTwoFactorEnrollment) {
        setPanel("twofactor_setup")
      } else if (res.data.assurance.requiresTwoFactorChallenge) {
        setPanel("twofactor_verify")
      } else if (res.data.memberships.length === 0 && res.data.user.staffRole === "none") {
        setPanel("onboarding")
      } else {
        await loadCompanyMembers(res.data)
        setPanel("security")
      }
    } catch {
      setMe(null)
      setMembers([])
    }
  }

  useEffect(() => {
    if (tokenParam.length > 0) {
      return
    }
    let active = true
    void getMobileMe()
      .then(async (res) => {
        if (!active) {
          return
        }
        setMe(res.data)
        if (res.data.assurance.requiresTwoFactorEnrollment) {
          setPanel("twofactor_setup")
        } else if (res.data.assurance.requiresTwoFactorChallenge) {
          setPanel("twofactor_verify")
        } else if (res.data.memberships.length === 0 && res.data.user.staffRole === "none") {
          setPanel("onboarding")
        } else {
          await loadCompanyMembers(res.data)
          if (active) {
            setPanel("security")
          }
        }
      })
      .catch(() => {
        if (active) {
          setMe(null)
          setMembers([])
        }
      })
    return () => {
      active = false
    }
  }, [tokenParam])

  function clearMessages() {
    setStatusMessage(null)
    setErrorMessage(null)
  }

  async function handleSignIn() {
    clearMessages()
    setBusy(true)
    try {
      const res = await authClient.signIn.email({ email: email.trim(), password })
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
    } finally {
      setBusy(false)
    }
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

  async function handleSignUp() {
    clearMessages()
    setBusy(true)
    try {
      const res = await authClient.signUp.email({
        name: name.trim(),
        email: email.trim(),
        password,
      })
      if (res.error) {
        setErrorMessage(res.error.message ?? "Registration failed.")
        return
      }
      setStatusMessage("Account created. Check email if verification is required, then continue.")
      await syncSession()
    } finally {
      setBusy(false)
    }
  }

  async function handleForgotPassword() {
    clearMessages()
    setBusy(true)
    try {
      const res = await authClient.requestPasswordReset({
        email: email.trim(),
        redirectTo: "shipswift://account",
      })
      if (res.error) {
        setErrorMessage(res.error.message ?? "Unable to request password reset.")
        return
      }
      setStatusMessage("If an account exists for that email, a reset link was dispatched.")
    } finally {
      setBusy(false)
    }
  }

  async function handleCompletePasswordReset() {
    clearMessages()
    if (!resetToken.trim()) {
      setErrorMessage("Enter the password reset token from your email.")
      return
    }
    if (resetNewPassword.length < 8) {
      setErrorMessage("Choose a password of at least 8 characters.")
      return
    }
    if (resetNewPassword !== resetConfirmPassword) {
      setErrorMessage("Passwords do not match.")
      return
    }
    setBusy(true)
    try {
      const res = await authClient.resetPassword({
        newPassword: resetNewPassword,
        token: resetToken.trim(),
      })
      if (res.error) {
        setErrorMessage(res.error.message ?? "Unable to reset password.")
        return
      }
      setResetToken("")
      setResetNewPassword("")
      setResetConfirmPassword("")
      setPanel("signin")
      setStatusMessage("Password updated. Sign in with your new password.")
    } finally {
      setBusy(false)
    }
  }

  async function handleEnableTwoFactor() {
    clearMessages()
    setBusy(true)
    try {
      const res = await authClient.twoFactor.enable({
        ...(password ? { password } : {}),
        issuer: "ShipSwift",
      })
      if (res.error || !res.data) {
        setErrorMessage(res.error?.message ?? "Unable to initialize 2FA.")
        return
      }
      const payload = res.data as { totpURI?: string; backupCodes?: string[] }
      setTotpUri(payload.totpURI ?? null)
      setBackupCodes(payload.backupCodes ?? [])
    } finally {
      setBusy(false)
    }
  }

  async function handleVerifyTotp() {
    clearMessages()
    setBusy(true)
    try {
      const res = await authClient.twoFactor.verifyTotp({ code: totpCode.trim() })
      if (res.error) {
        setErrorMessage(res.error.message ?? "Invalid 6-digit code.")
        return
      }
      setTotpCode("")
      if (backupCodes.length > 0) {
        setPanel("backup_codes")
      } else {
        await syncSession()
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleVerifyBackupCode() {
    clearMessages()
    setBusy(true)
    try {
      const res = await authClient.twoFactor.verifyBackupCode({ code: recoveryCode.trim() })
      if (res.error) {
        setErrorMessage(res.error.message ?? "Invalid recovery code.")
        return
      }
      setRecoveryCode("")
      await syncSession()
    } finally {
      setBusy(false)
    }
  }

  async function handleOnboardCompany() {
    clearMessages()
    setBusy(true)
    try {
      await createMobileCompany({
        name: companyName.trim(),
        country: companyCountry.trim(),
        defaultService: "Ocean freight",
      })
      setCompanyName("")
      setCompanyCountry("")
      setStatusMessage("Company created cleanly.")
      await syncSession()
    } catch (err) {
      setErrorMessage(err instanceof ApiClientError ? err.message : "Company onboarding failed.")
    } finally {
      setBusy(false)
    }
  }

  async function handleInvitation(action: "accept" | "decline") {
    clearMessages()
    setBusy(true)
    try {
      if (action === "accept") {
        await acceptMobileInvitation(inviteToken.trim())
        setStatusMessage("Joined company workspace.")
      } else {
        await declineMobileInvitation(inviteToken.trim())
        setStatusMessage("Invitation declined.")
      }
      setInviteToken("")
      await syncSession()
    } catch (err) {
      setErrorMessage(err instanceof ApiClientError ? err.message : "Invitation action failed.")
    } finally {
      setBusy(false)
    }
  }

  async function handleTransferAdmin() {
    if (!me?.activeCompanyId || !selectedTransferMemberId) {
      setErrorMessage("Select a teammate before transferring company administrator ownership.")
      return
    }
    clearMessages()
    setBusy(true)
    try {
      const res = await transferMobileCompanyAdmin(me.activeCompanyId, {
        toMemberId: selectedTransferMemberId,
        ...(reverifyPassword ? { currentPassword: reverifyPassword } : {}),
        ...(reverifyTotpCode.trim() ? { totpCode: reverifyTotpCode.trim() } : {}),
      })
      setMembers(res.data)
      setReverifyPassword("")
      setReverifyTotpCode("")
      setStatusMessage("Company administrator ownership transferred.")
      await syncSession()
    } catch (err) {
      setErrorMessage(err instanceof ApiClientError ? err.message : "Admin transfer failed.")
    } finally {
      setBusy(false)
    }
  }

  async function handleDeleteAccount() {
    clearMessages()
    setBusy(true)
    try {
      await requestMobileAccountDeletion({
        confirmEmail: deleteEmailConfirm.trim(),
        currentPassword: reverifyPassword || undefined,
        totpCode: reverifyTotpCode.trim() || undefined,
      })
      await authClient.signOut()
      setMe(null)
      setMembers([])
      setReverifyPassword("")
      setReverifyTotpCode("")
      setPanel("signin")
      setStatusMessage("Account deleted and mobile sessions revoked.")
    } catch (err) {
      setErrorMessage(err instanceof ApiClientError ? err.message : "Deletion blocked or failed.")
    } finally {
      setBusy(false)
    }
  }

  async function handleLeaveActiveCompany() {
    if (!me?.activeCompanyId) {
      return
    }
    clearMessages()
    try {
      await leaveMobileCompany(me.activeCompanyId)
      setStatusMessage("Left active company.")
      await syncSession()
    } catch (err) {
      setErrorMessage(err instanceof ApiClientError ? err.message : "Unable to leave company.")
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
    await authClient.signOut()
    setMe(null)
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
            <Card style={styles.card}>
              <ThemedText type="subtitle">Sign in to ShipSwift</ThemedText>
              <TextInput
                style={styles.input}
                placeholder="Work email"
                autoCapitalize="none"
                keyboardType="email-address"
                value={email}
                onChangeText={setEmail}
              />
              <TextInput
                style={styles.input}
                placeholder="Password"
                secureTextEntry
                value={password}
                onChangeText={setPassword}
              />
              <Button
                label={busy ? "Signing in..." : "Sign in"}
                onPress={() => void handleSignIn()}
              />
              <Button
                label="Continue with Google"
                variant="outline"
                onPress={() => void handleSocialSignIn("google")}
              />
              <Button
                label="Continue with Apple"
                variant="secondary"
                onPress={() => void handleSocialSignIn("apple")}
              />
            </Card>
          ) : null}

          {panel === "signup" ? (
            <Card style={styles.card}>
              <ThemedText type="subtitle">Create account</ThemedText>
              <TextInput
                style={styles.input}
                placeholder="Full name"
                value={name}
                onChangeText={setName}
              />
              <TextInput
                style={styles.input}
                placeholder="Work email"
                autoCapitalize="none"
                value={email}
                onChangeText={setEmail}
              />
              <TextInput
                style={styles.input}
                placeholder="Password (min 8 chars)"
                secureTextEntry
                value={password}
                onChangeText={setPassword}
              />
              <Button
                label={busy ? "Creating..." : "Create account"}
                onPress={() => void handleSignUp()}
              />
            </Card>
          ) : null}

          {panel === "forgot" ? (
            <Card style={styles.card}>
              <ThemedText type="subtitle">Recover password</ThemedText>
              <TextInput
                style={styles.input}
                placeholder="Account email"
                autoCapitalize="none"
                value={email}
                onChangeText={setEmail}
              />
              <Button label="Send reset link" onPress={() => void handleForgotPassword()} />
              <Button
                label="Have a reset token? Set new password"
                variant="outline"
                onPress={() => {
                  clearMessages()
                  setPanel("reset_password")
                }}
              />
            </Card>
          ) : null}

          {panel === "reset_password" ? (
            <Card style={styles.card}>
              <ThemedText type="subtitle">Set a new password</ThemedText>
              <TextInput
                style={styles.input}
                placeholder="Reset token from email"
                autoCapitalize="none"
                value={resetToken}
                onChangeText={setResetToken}
              />
              <TextInput
                style={styles.input}
                placeholder="New password (min 8 chars)"
                secureTextEntry
                value={resetNewPassword}
                onChangeText={setResetNewPassword}
              />
              <TextInput
                style={styles.input}
                placeholder="Confirm new password"
                secureTextEntry
                value={resetConfirmPassword}
                onChangeText={setResetConfirmPassword}
              />
              <Button label="Update password" onPress={() => void handleCompletePasswordReset()} />
            </Card>
          ) : null}

          {panel === "twofactor_setup" ? (
            <Card style={styles.card}>
              <ThemedText type="subtitle">Authenticator 2FA setup</ThemedText>
              <TextInput
                style={styles.input}
                placeholder="Password (if password account)"
                secureTextEntry
                value={password}
                onChangeText={setPassword}
              />
              <Button label="Generate TOTP key" onPress={() => void handleEnableTwoFactor()} />
              {totpUri ? (
                <View style={styles.secretBox}>
                  <ThemedText type="smallBold">Authenticator URI / Manual Key</ThemedText>
                  <ThemedText type="code" selectable>
                    {totpUri}
                  </ThemedText>
                  <TextInput
                    style={styles.input}
                    placeholder="Enter 6-digit code to activate"
                    keyboardType="numeric"
                    value={totpCode}
                    onChangeText={setTotpCode}
                  />
                  <Button label="Verify & Enable 2FA" onPress={() => void handleVerifyTotp()} />
                </View>
              ) : null}
            </Card>
          ) : null}

          {panel === "twofactor_verify" ? (
            <Card style={styles.card}>
              <ThemedText type="subtitle">Enter authenticator code</ThemedText>
              <TextInput
                style={styles.input}
                placeholder="6-digit TOTP code"
                keyboardType="numeric"
                value={totpCode}
                onChangeText={setTotpCode}
              />
              <Button label="Verify session" onPress={() => void handleVerifyTotp()} />
            </Card>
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
            <Card style={styles.card}>
              <ThemedText type="subtitle">Use backup recovery code</ThemedText>
              <TextInput
                style={styles.input}
                placeholder="Single-use recovery code"
                value={recoveryCode}
                onChangeText={setRecoveryCode}
              />
              <Button label="Verify recovery code" onPress={() => void handleVerifyBackupCode()} />
            </Card>
          ) : null}

          {panel === "onboarding" ? (
            <Card style={styles.card}>
              <ThemedText type="subtitle">Set up your company</ThemedText>
              <TextInput
                style={styles.input}
                placeholder="Company name"
                value={companyName}
                onChangeText={setCompanyName}
              />
              <TextInput
                style={styles.input}
                placeholder="Country"
                value={companyCountry}
                onChangeText={setCompanyCountry}
              />
              <Button
                label="Create company workspace"
                onPress={() => void handleOnboardCompany()}
              />
            </Card>
          ) : null}

          {panel === "invitation" ? (
            <Card style={styles.card}>
              <ThemedText type="subtitle">Company invitation</ThemedText>
              <TextInput
                style={styles.input}
                placeholder="Paste invitation token"
                autoCapitalize="none"
                value={inviteToken}
                onChangeText={setInviteToken}
              />
              <Button label="Accept invitation" onPress={() => void handleInvitation("accept")} />
              <Button
                label="Decline invitation"
                variant="outline"
                onPress={() => void handleInvitation("decline")}
              />
            </Card>
          ) : null}

          {panel === "security" ? (
            <Card style={styles.card}>
              <ThemedText type="subtitle">Account & company actions</ThemedText>
              {me ? (
                <ThemedText type="small" themeColor="textSecondary">
                  Signed in as {me.user.email}
                </ThemedText>
              ) : null}
              {me && me.memberships.length > 0 ? (
                <View style={styles.secretBox}>
                  <ThemedText type="smallBold">Active company workspace</ThemedText>
                  <View style={styles.chipRow}>
                    {me.memberships.map((membership) => {
                      const isActive = membership.companyId === me.activeCompanyId
                      return (
                        <Button
                          key={membership.companyId}
                          label={`${membership.companyName}${isActive ? " (Active)" : ""}`}
                          variant={isActive ? "primary" : "outline"}
                          onPress={() =>
                            void handleSwitchActiveCompany(
                              membership.companyId,
                              membership.companyName,
                            )
                          }
                        />
                      )
                    })}
                  </View>
                </View>
              ) : null}
              <Button
                label="Leave active company"
                variant="outline"
                onPress={() => void handleLeaveActiveCompany()}
              />

              <ThemedText type="smallBold">Fresh verification for sensitive actions</ThemedText>
              <TextInput
                style={styles.input}
                placeholder="Current password (if password account)"
                secureTextEntry
                value={reverifyPassword}
                onChangeText={setReverifyPassword}
              />
              <TextInput
                style={styles.input}
                placeholder="Or 6-digit authenticator code (if 2FA enabled)"
                keyboardType="number-pad"
                value={reverifyTotpCode}
                onChangeText={setReverifyTotpCode}
              />

              {me?.activeRole === "customer_admin" ? (
                members.some((member) => member.userId !== me.user.id) ? (
                  <View style={styles.secretBox}>
                    <ThemedText type="smallBold">Transfer company admin ownership</ThemedText>
                    <View style={styles.chipRow}>
                      {members
                        .filter((member) => member.userId !== me.user.id)
                        .map((member) => (
                          <Button
                            key={member.id}
                            label={member.name || member.email}
                            variant={selectedTransferMemberId === member.id ? "primary" : "outline"}
                            onPress={() => setSelectedTransferMemberId(member.id)}
                          />
                        ))}
                    </View>
                    <Button
                      label="Transfer admin ownership"
                      variant="outline"
                      onPress={() => void handleTransferAdmin()}
                    />
                  </View>
                ) : (
                  <ThemedText type="small" themeColor="textSecondary">
                    You are the sole administrator of the active company. Invite a teammate in web
                    Team settings to transfer administrator ownership before leaving or deleting
                    your account.
                  </ThemedText>
                )
              ) : null}

              <TextInput
                style={styles.input}
                placeholder="Confirm account email to delete"
                autoCapitalize="none"
                value={deleteEmailConfirm}
                onChangeText={setDeleteEmailConfirm}
              />
              <Button
                label="Delete account"
                variant="outline"
                onPress={() => void handleDeleteAccount()}
              />
              <Button label="Sign out" variant="secondary" onPress={() => void handleSignOut()} />
            </Card>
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
  secretBox: { gap: Spacing.two, paddingTop: Spacing.two },
  input: {
    borderWidth: 1,
    borderColor: BrandPalette.line,
    backgroundColor: BrandPalette.white,
    borderRadius: Radii.control,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    fontSize: 14,
    color: BrandPalette.ink,
  },
  errorText: { color: "#b91c1c" },
})
