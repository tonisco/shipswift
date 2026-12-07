import { zodResolver } from "@hookform/resolvers/zod"
import { useState } from "react"
import { Controller, useForm } from "react-hook-form"
import { StyleSheet, View } from "react-native"
import { z } from "zod"

import { ThemedText } from "@/components/themed-text"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { FormTextField } from "@/components/ui/form-field"
import { Spacing } from "@/constants/theme"
import type { MobileCompanyMember, MobileMeResponse } from "@/lib/api"

const signInSchema = z.object({
  email: z.string().trim().email("Enter a valid work email."),
  password: z.string().min(1, "Enter your password."),
})

const signUpSchema = z.object({
  name: z.string().trim().min(2, "Enter your full name."),
  email: z.string().trim().email("Enter a valid work email."),
  password: z.string().min(8, "Password must be at least 8 characters."),
})

const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Enter your account email."),
})

const resetPasswordSchema = z
  .object({
    token: z.string().trim().min(1, "Enter the password reset token from your email."),
    newPassword: z.string().min(8, "Choose a password of at least 8 characters."),
    confirmPassword: z.string().min(1, "Confirm your new password."),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"],
  })

const enableTwoFactorSchema = z.object({
  password: z.string(),
})

const totpCodeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Enter a 6-digit authenticator code."),
})

const recoveryCodeSchema = z.object({
  code: z.string().trim().min(4, "Enter a backup recovery code."),
})

const onboardingCompanySchema = z.object({
  name: z.string().trim().min(2, "Enter your company name."),
  country: z.string().trim().min(2, "Enter the company country."),
})

const invitationSchema = z.object({
  token: z.string().trim().min(10, "Paste a valid invitation token."),
})

const transferAdminSchema = z.object({
  toMemberId: z.string().uuid("Select a teammate to receive administrator ownership."),
  currentPassword: z.string().optional(),
  totpCode: z
    .string()
    .trim()
    .refine(
      (value) => value.length === 0 || /^\d{6}$/.test(value),
      "Enter a 6-digit authenticator code.",
    )
    .optional(),
})

const deleteAccountSchema = z.object({
  confirmEmail: z.string().trim().email("Enter your account email to confirm deletion."),
  currentPassword: z.string().optional(),
  totpCode: z
    .string()
    .trim()
    .refine(
      (value) => value.length === 0 || /^\d{6}$/.test(value),
      "Enter a 6-digit authenticator code.",
    )
    .optional(),
})

const closeCompanySchema = z.object({
  confirmCompanyName: z.string().trim().min(2, "Enter the active company name to confirm closure."),
  reason: z.string().trim().max(500).optional(),
  currentPassword: z.string().optional(),
  totpCode: z
    .string()
    .trim()
    .refine(
      (value) => value.length === 0 || /^\d{6}$/.test(value),
      "Enter a 6-digit authenticator code.",
    )
    .optional(),
})

export function extractTotpSecret(totpUri: string | null): string | null {
  if (!totpUri) return null
  try {
    const parsed = new URL(totpUri)
    const secret = parsed.searchParams.get("secret")
    if (secret && secret.trim().length > 0) return secret.trim()
  } catch {
    // Fallback below if custom URI parsing fails in older JS engines.
  }
  const match = /[?&]secret=([^&]+)/i.exec(totpUri)
  return match?.[1] ? decodeURIComponent(match[1]) : null
}

export type SignInValues = z.infer<typeof signInSchema>
export type SignUpValues = z.infer<typeof signUpSchema>
export type ForgotPasswordValues = z.infer<typeof forgotPasswordSchema>
export type ResetPasswordValues = z.infer<typeof resetPasswordSchema>
export type EnableTwoFactorValues = z.infer<typeof enableTwoFactorSchema>
export type TotpCodeValues = z.infer<typeof totpCodeSchema>
export type RecoveryCodeValues = z.infer<typeof recoveryCodeSchema>
export type OnboardingCompanyValues = z.infer<typeof onboardingCompanySchema>
export type InvitationValues = z.infer<typeof invitationSchema>
export type TransferAdminValues = z.infer<typeof transferAdminSchema>
export type DeleteAccountValues = z.infer<typeof deleteAccountSchema>
export type CloseCompanyValues = z.infer<typeof closeCompanySchema>

export function SignInForm({
  onSubmit,
  onSocialSignIn,
}: {
  readonly onSubmit: (values: SignInValues) => Promise<void>
  readonly onSocialSignIn: (provider: "google" | "apple") => Promise<void>
}) {
  const {
    control,
    handleSubmit,
    formState: { isSubmitting },
  } = useForm<SignInValues>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: "", password: "" },
  })

  return (
    <Card style={styles.card}>
      <ThemedText type="subtitle">Sign in to ShipSwift</ThemedText>
      <FormTextField
        control={control}
        name="email"
        placeholder="Work email"
        autoCapitalize="none"
        keyboardType="email-address"
      />
      <FormTextField control={control} name="password" placeholder="Password" secureTextEntry />
      <Button
        label={isSubmitting ? "Signing in..." : "Sign in"}
        disabled={isSubmitting}
        onPress={() => void handleSubmit(onSubmit)()}
      />
      <Button
        label="Continue with Google"
        variant="outline"
        disabled={isSubmitting}
        onPress={() => void onSocialSignIn("google")}
      />
      <Button
        label="Continue with Apple"
        variant="secondary"
        disabled={isSubmitting}
        onPress={() => void onSocialSignIn("apple")}
      />
    </Card>
  )
}

export function SignUpForm({
  onSubmit,
}: {
  readonly onSubmit: (values: SignUpValues) => Promise<void>
}) {
  const {
    control,
    handleSubmit,
    formState: { isSubmitting },
  } = useForm<SignUpValues>({
    resolver: zodResolver(signUpSchema),
    defaultValues: { name: "", email: "", password: "" },
  })

  return (
    <Card style={styles.card}>
      <ThemedText type="subtitle">Create account</ThemedText>
      <FormTextField control={control} name="name" placeholder="Full name" />
      <FormTextField
        control={control}
        name="email"
        placeholder="Work email"
        autoCapitalize="none"
        keyboardType="email-address"
      />
      <FormTextField
        control={control}
        name="password"
        placeholder="Password (min 8 chars)"
        secureTextEntry
      />
      <Button
        label={isSubmitting ? "Creating..." : "Create account"}
        disabled={isSubmitting}
        onPress={() => void handleSubmit(onSubmit)()}
      />
    </Card>
  )
}

export function ForgotPasswordForm({
  onSubmit,
  onHaveToken,
}: {
  readonly onSubmit: (values: ForgotPasswordValues) => Promise<void>
  readonly onHaveToken: () => void
}) {
  const {
    control,
    handleSubmit,
    formState: { isSubmitting },
  } = useForm<ForgotPasswordValues>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
  })

  return (
    <Card style={styles.card}>
      <ThemedText type="subtitle">Recover password</ThemedText>
      <FormTextField
        control={control}
        name="email"
        placeholder="Account email"
        autoCapitalize="none"
        keyboardType="email-address"
      />
      <Button
        label={isSubmitting ? "Sending..." : "Send reset link"}
        disabled={isSubmitting}
        onPress={() => void handleSubmit(onSubmit)()}
      />
      <Button
        label="Have a reset token? Set new password"
        variant="outline"
        onPress={onHaveToken}
      />
    </Card>
  )
}

export function ResetPasswordForm({
  initialToken,
  onSubmit,
}: {
  readonly initialToken: string
  readonly onSubmit: (values: ResetPasswordValues) => Promise<boolean>
}) {
  const {
    control,
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = useForm<ResetPasswordValues>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: {
      token: initialToken,
      newPassword: "",
      confirmPassword: "",
    },
  })

  async function submitReset(values: ResetPasswordValues) {
    const succeeded = await onSubmit(values)
    if (succeeded) {
      reset({ token: "", newPassword: "", confirmPassword: "" })
    }
  }

  return (
    <Card style={styles.card}>
      <ThemedText type="subtitle">Set a new password</ThemedText>
      <FormTextField
        control={control}
        name="token"
        placeholder="Reset token from email"
        autoCapitalize="none"
      />
      <FormTextField
        control={control}
        name="newPassword"
        placeholder="New password (min 8 chars)"
        secureTextEntry
      />
      <FormTextField
        control={control}
        name="confirmPassword"
        placeholder="Confirm new password"
        secureTextEntry
      />
      <Button
        label={isSubmitting ? "Updating..." : "Update password"}
        disabled={isSubmitting}
        onPress={() => void handleSubmit(submitReset)()}
      />
    </Card>
  )
}

export function TwoFactorSetupForm({
  totpUri,
  onEnable,
  onVerify,
}: {
  readonly totpUri: string | null
  readonly onEnable: (values: EnableTwoFactorValues) => Promise<void>
  readonly onVerify: (values: TotpCodeValues) => Promise<boolean>
}) {
  const enableForm = useForm<EnableTwoFactorValues>({
    resolver: zodResolver(enableTwoFactorSchema),
    defaultValues: { password: "" },
  })
  const verifyForm = useForm<TotpCodeValues>({
    resolver: zodResolver(totpCodeSchema),
    defaultValues: { code: "" },
  })

  async function submitVerify(values: TotpCodeValues) {
    const succeeded = await onVerify(values)
    if (succeeded) {
      verifyForm.reset({ code: "" })
    }
  }

  return (
    <Card style={styles.card}>
      <ThemedText type="subtitle">Authenticator 2FA setup</ThemedText>
      <FormTextField
        control={enableForm.control}
        name="password"
        placeholder="Password (if password account)"
        secureTextEntry
      />
      <Button
        label={enableForm.formState.isSubmitting ? "Generating..." : "Generate TOTP key"}
        disabled={enableForm.formState.isSubmitting}
        onPress={() => void enableForm.handleSubmit(onEnable)()}
      />
      {totpUri ? (
        <View style={styles.secretBox}>
          {extractTotpSecret(totpUri) ? (
            <>
              <ThemedText type="smallBold">Manual setup key</ThemedText>
              <ThemedText type="code" selectable>
                {extractTotpSecret(totpUri)}
              </ThemedText>
            </>
          ) : null}
          <ThemedText type="smallBold">Authenticator URI</ThemedText>
          <ThemedText type="code" selectable>
            {totpUri}
          </ThemedText>
          <FormTextField
            control={verifyForm.control}
            name="code"
            placeholder="Enter 6-digit code to activate"
            keyboardType="numeric"
          />
          <Button
            label={verifyForm.formState.isSubmitting ? "Verifying..." : "Verify & Enable 2FA"}
            disabled={verifyForm.formState.isSubmitting}
            onPress={() => void verifyForm.handleSubmit(submitVerify)()}
          />
        </View>
      ) : null}
    </Card>
  )
}

export function TwoFactorVerifyForm({
  onSubmit,
}: {
  readonly onSubmit: (values: TotpCodeValues) => Promise<boolean>
}) {
  const {
    control,
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = useForm<TotpCodeValues>({
    resolver: zodResolver(totpCodeSchema),
    defaultValues: { code: "" },
  })

  async function submitCode(values: TotpCodeValues) {
    const succeeded = await onSubmit(values)
    if (succeeded) {
      reset({ code: "" })
    }
  }

  return (
    <Card style={styles.card}>
      <ThemedText type="subtitle">Enter authenticator code</ThemedText>
      <FormTextField
        control={control}
        name="code"
        placeholder="6-digit TOTP code"
        keyboardType="numeric"
      />
      <Button
        label={isSubmitting ? "Verifying..." : "Verify session"}
        disabled={isSubmitting}
        onPress={() => void handleSubmit(submitCode)()}
      />
    </Card>
  )
}

export function RecoveryCodeForm({
  onSubmit,
}: {
  readonly onSubmit: (values: RecoveryCodeValues) => Promise<boolean>
}) {
  const {
    control,
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = useForm<RecoveryCodeValues>({
    resolver: zodResolver(recoveryCodeSchema),
    defaultValues: { code: "" },
  })

  async function submitCode(values: RecoveryCodeValues) {
    const succeeded = await onSubmit(values)
    if (succeeded) {
      reset({ code: "" })
    }
  }

  return (
    <Card style={styles.card}>
      <ThemedText type="subtitle">Use backup recovery code</ThemedText>
      <FormTextField control={control} name="code" placeholder="Single-use recovery code" />
      <Button
        label={isSubmitting ? "Verifying..." : "Verify recovery code"}
        disabled={isSubmitting}
        onPress={() => void handleSubmit(submitCode)()}
      />
    </Card>
  )
}

export function OnboardingCompanyForm({
  onSubmit,
}: {
  readonly onSubmit: (values: OnboardingCompanyValues) => Promise<boolean>
}) {
  const {
    control,
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = useForm<OnboardingCompanyValues>({
    resolver: zodResolver(onboardingCompanySchema),
    defaultValues: { name: "", country: "" },
  })

  async function submitCompany(values: OnboardingCompanyValues) {
    const succeeded = await onSubmit(values)
    if (succeeded) {
      reset({ name: "", country: "" })
    }
  }

  return (
    <Card style={styles.card}>
      <ThemedText type="subtitle">Set up your company</ThemedText>
      <FormTextField control={control} name="name" placeholder="Company name" />
      <FormTextField control={control} name="country" placeholder="Country" />
      <Button
        label={isSubmitting ? "Creating..." : "Create company workspace"}
        disabled={isSubmitting}
        onPress={() => void handleSubmit(submitCompany)()}
      />
    </Card>
  )
}

export function VerifyEmailPanel({
  email,
  emailVerified,
  busy,
  onResend,
  onRefresh,
}: {
  readonly email: string | null
  readonly emailVerified: boolean
  readonly busy: boolean
  readonly onResend: (email: string) => Promise<void>
  readonly onRefresh: () => Promise<void>
}) {
  return (
    <Card style={styles.card}>
      <ThemedText type="subtitle">Verify your email</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {emailVerified
          ? "Your email address is verified."
          : "Confirm your email address using the verification link sent to your inbox before accessing company workspaces."}
      </ThemedText>
      {email ? (
        <>
          <ThemedText type="code">{email}</ThemedText>
          <Button
            label={busy ? "Sending..." : "Resend verification email"}
            disabled={busy}
            onPress={() => void onResend(email)}
          />
        </>
      ) : (
        <ThemedText type="small" themeColor="textSecondary">
          Sign in on the Sign In tab first so we know which account email to verify.
        </ThemedText>
      )}
      <Button
        label="I've verified my email"
        variant="outline"
        disabled={busy}
        onPress={() => void onRefresh()}
      />
    </Card>
  )
}

export function InvitationForm({
  initialToken = "",
  onAccept,
  onDecline,
}: {
  readonly initialToken?: string
  readonly onAccept: (values: InvitationValues) => Promise<boolean>
  readonly onDecline: (values: InvitationValues) => Promise<boolean>
}) {
  const [activeAction, setActiveAction] = useState<"accept" | "decline" | null>(null)
  const {
    control,
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = useForm<InvitationValues>({
    resolver: zodResolver(invitationSchema),
    defaultValues: { token: initialToken },
  })

  async function runAction(action: "accept" | "decline", values: InvitationValues) {
    setActiveAction(action)
    try {
      const succeeded = action === "accept" ? await onAccept(values) : await onDecline(values)
      if (succeeded) {
        reset({ token: "" })
      }
    } finally {
      setActiveAction(null)
    }
  }

  return (
    <Card style={styles.card}>
      <ThemedText type="subtitle">Company invitation</ThemedText>
      <FormTextField
        control={control}
        name="token"
        placeholder="Paste invitation token"
        autoCapitalize="none"
      />
      <Button
        label={activeAction === "accept" ? "Accepting..." : "Accept invitation"}
        disabled={isSubmitting}
        onPress={() => void handleSubmit((values) => runAction("accept", values))()}
      />
      <Button
        label={activeAction === "decline" ? "Declining..." : "Decline invitation"}
        variant="outline"
        disabled={isSubmitting}
        onPress={() => void handleSubmit((values) => runAction("decline", values))()}
      />
    </Card>
  )
}

function TransferAdminForm({
  candidates,
  onSubmit,
}: {
  readonly candidates: readonly MobileCompanyMember[]
  readonly onSubmit: (values: TransferAdminValues) => Promise<boolean>
}) {
  const {
    control,
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = useForm<TransferAdminValues>({
    resolver: zodResolver(transferAdminSchema),
    defaultValues: {
      toMemberId: candidates[0]?.id ?? "",
      currentPassword: "",
      totpCode: "",
    },
  })

  async function submitTransfer(values: TransferAdminValues) {
    const succeeded = await onSubmit(values)
    if (succeeded) {
      reset({ toMemberId: candidates[0]?.id ?? "", currentPassword: "", totpCode: "" })
    }
  }

  return (
    <View style={styles.secretBox}>
      <ThemedText type="smallBold">Transfer company admin ownership</ThemedText>
      <Controller
        control={control}
        name="toMemberId"
        render={({ field: { value, onChange }, fieldState: { error } }) => (
          <View style={styles.secretBox}>
            <View style={styles.chipRow}>
              {candidates.map((member) => (
                <Button
                  key={member.id}
                  label={member.name || member.email}
                  variant={value === member.id ? "primary" : "outline"}
                  onPress={() => onChange(member.id)}
                />
              ))}
            </View>
            {error?.message ? (
              <ThemedText type="small" style={styles.errorText}>
                {error.message}
              </ThemedText>
            ) : null}
          </View>
        )}
      />
      <FormTextField
        control={control}
        name="currentPassword"
        placeholder="Current password (if password account)"
        secureTextEntry
      />
      <FormTextField
        control={control}
        name="totpCode"
        placeholder="Or 6-digit authenticator code (if 2FA enabled)"
        keyboardType="number-pad"
      />
      <Button
        label={isSubmitting ? "Transferring..." : "Transfer admin ownership"}
        variant="outline"
        disabled={isSubmitting}
        onPress={() => void handleSubmit(submitTransfer)()}
      />
    </View>
  )
}

function CloseCompanyForm({
  companyName,
  onSubmit,
}: {
  readonly companyName: string
  readonly onSubmit: (values: CloseCompanyValues) => Promise<boolean>
}) {
  const {
    control,
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = useForm<CloseCompanyValues>({
    resolver: zodResolver(closeCompanySchema),
    defaultValues: {
      confirmCompanyName: "",
      reason: "",
      currentPassword: "",
      totpCode: "",
    },
  })

  async function submitClose(values: CloseCompanyValues) {
    const succeeded = await onSubmit(values)
    if (succeeded) {
      reset({ confirmCompanyName: "", reason: "", currentPassword: "", totpCode: "" })
    }
  }

  return (
    <View style={styles.secretBox}>
      <ThemedText type="smallBold">Close sole-admin company workspace</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        As the sole administrator, you can close {companyName} after verifying your step-up factor.
      </ThemedText>
      <FormTextField
        control={control}
        name="confirmCompanyName"
        placeholder={`Type "${companyName}" to confirm`}
      />
      <FormTextField control={control} name="reason" placeholder="Closure reason (optional)" />
      <FormTextField
        control={control}
        name="currentPassword"
        placeholder="Current password (if password account)"
        secureTextEntry
      />
      <FormTextField
        control={control}
        name="totpCode"
        placeholder="Or 6-digit authenticator code (if 2FA enabled)"
        keyboardType="number-pad"
      />
      <Button
        label={isSubmitting ? "Closing company..." : "Close company workspace"}
        variant="outline"
        disabled={isSubmitting}
        onPress={() => void handleSubmit(submitClose)()}
      />
    </View>
  )
}

function DeleteAccountForm({
  onSubmit,
}: {
  readonly onSubmit: (values: DeleteAccountValues) => Promise<boolean>
}) {
  const {
    control,
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = useForm<DeleteAccountValues>({
    resolver: zodResolver(deleteAccountSchema),
    defaultValues: {
      confirmEmail: "",
      currentPassword: "",
      totpCode: "",
    },
  })

  async function submitDelete(values: DeleteAccountValues) {
    const succeeded = await onSubmit(values)
    if (succeeded) {
      reset({ confirmEmail: "", currentPassword: "", totpCode: "" })
    }
  }

  return (
    <View style={styles.secretBox}>
      <ThemedText type="smallBold">Delete personal account</ThemedText>
      <FormTextField
        control={control}
        name="confirmEmail"
        placeholder="Confirm account email to delete"
        autoCapitalize="none"
        keyboardType="email-address"
      />
      <FormTextField
        control={control}
        name="currentPassword"
        placeholder="Current password (if password account)"
        secureTextEntry
      />
      <FormTextField
        control={control}
        name="totpCode"
        placeholder="Or 6-digit authenticator code (if 2FA enabled)"
        keyboardType="number-pad"
      />
      <Button
        label={isSubmitting ? "Deleting..." : "Delete account"}
        variant="outline"
        disabled={isSubmitting}
        onPress={() => void handleSubmit(submitDelete)()}
      />
    </View>
  )
}

export function SecurityActionsPanel({
  me,
  members,
  busy,
  onSwitchCompany,
  onLeaveCompany,
  onCloseCompany,
  onTransferAdmin,
  onRegenerateBackupCodes,
  onDisableTwoFactor,
  onRevokeOtherSessions,
  onDeleteAccount,
  onSignOut,
}: {
  readonly me: MobileMeResponse["data"] | null
  readonly members: readonly MobileCompanyMember[]
  readonly busy: boolean
  readonly onSwitchCompany: (companyId: string, companyName: string) => Promise<void>
  readonly onLeaveCompany: () => Promise<void>
  readonly onCloseCompany: (values: CloseCompanyValues) => Promise<boolean>
  readonly onTransferAdmin: (values: TransferAdminValues) => Promise<boolean>
  readonly onRegenerateBackupCodes: (password: string) => Promise<void>
  readonly onDisableTwoFactor: (password: string) => Promise<void>
  readonly onRevokeOtherSessions: () => Promise<void>
  readonly onDeleteAccount: (values: DeleteAccountValues) => Promise<boolean>
  readonly onSignOut: () => Promise<void>
}) {
  const transferCandidates = me ? members.filter((member) => member.userId !== me.user.id) : []
  const twoFactorManageForm = useForm<EnableTwoFactorValues>({
    resolver: zodResolver(enableTwoFactorSchema),
    defaultValues: { password: "" },
  })
  const activeMembership = me?.memberships.find((m) => m.companyId === me.activeCompanyId) ?? null

  return (
    <Card style={styles.card}>
      <ThemedText type="subtitle">Account & company actions</ThemedText>
      {me ? (
        <ThemedText type="small" themeColor="textSecondary">
          Signed in as {me.user.email}
        </ThemedText>
      ) : null}
      {me?.user.twoFactorEnabled ? (
        <View style={styles.secretBox}>
          <ThemedText type="smallBold">Two-factor management</ThemedText>
          <FormTextField
            control={twoFactorManageForm.control}
            name="password"
            placeholder="Password (required for password accounts)"
            secureTextEntry
          />
          <View style={styles.chipRow}>
            <Button
              label="Regenerate backup codes"
              variant="outline"
              disabled={busy}
              onPress={() =>
                void onRegenerateBackupCodes(twoFactorManageForm.getValues("password"))
              }
            />
            {!me.assurance.requiredByPolicy ? (
              <Button
                label="Disable 2FA"
                variant="outline"
                disabled={busy}
                onPress={() => void onDisableTwoFactor(twoFactorManageForm.getValues("password"))}
              />
            ) : null}
          </View>
        </View>
      ) : null}
      <Button
        label="Sign out all other devices"
        variant="outline"
        disabled={busy || !me}
        onPress={() => void onRevokeOtherSessions()}
      />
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
                  disabled={busy}
                  onPress={() => void onSwitchCompany(membership.companyId, membership.companyName)}
                />
              )
            })}
          </View>
        </View>
      ) : null}
      <Button
        label="Leave active company"
        variant="outline"
        disabled={busy || !me?.activeCompanyId}
        onPress={() => void onLeaveCompany()}
      />

      {me?.activeRole === "customer_admin" ? (
        transferCandidates.length > 0 ? (
          <TransferAdminForm
            key={me.activeCompanyId ?? "transfer"}
            candidates={transferCandidates}
            onSubmit={onTransferAdmin}
          />
        ) : activeMembership ? (
          <CloseCompanyForm
            key={activeMembership.companyId}
            companyName={activeMembership.companyName}
            onSubmit={onCloseCompany}
          />
        ) : null
      ) : null}

      <DeleteAccountForm onSubmit={onDeleteAccount} />
      <Button label="Sign out" variant="secondary" onPress={() => void onSignOut()} />
    </Card>
  )
}

const styles = StyleSheet.create({
  card: { gap: Spacing.three },
  secretBox: { gap: Spacing.two, paddingTop: Spacing.two },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.two },
  errorText: { color: "#b91c1c" },
})
