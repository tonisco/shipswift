"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { ArrowRight, CheckCircle2, Shield } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useState } from "react"
import { useForm } from "react-hook-form"
import QRCode from "react-qr-code"
import { z } from "zod"

import { Button } from "@/components/ui/button"
import { FormCheckboxField, FormTextField } from "@/components/ui/form-field"
import { authClient } from "@/lib/auth-client"
import { normalizeSafeNext, resolvePostAuthDestination } from "@/lib/post-auth-route"

const BACKUP_CODES_SESSION_KEY = "shipswift-pending-backup-codes"

const twoFactorStartSchema = z.object({
  password: z.string(),
})

const totpCodeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Enter the 6-digit code from your authenticator app."),
})

const regenerateBackupCodesSchema = z.object({
  password: z.string(),
  confirmedReplace: z.boolean().refine((val) => val, {
    message: "Confirm invalidation of all existing backup codes before generating new ones.",
  }),
})

const recoveryCodeSchema = z.object({
  code: z.string().trim().min(4, "Enter one unused backup code."),
})

function extractTotpSecret(totpUri: string): string | null {
  try {
    const parsed = new URL(totpUri)
    return parsed.searchParams.get("secret")
  } catch {
    return null
  }
}

export function TwoFactorSetupView() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const nextParam = normalizeSafeNext(searchParams.get("next"))

  const [totpUri, setTotpUri] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const startForm = useForm<z.infer<typeof twoFactorStartSchema>>({
    resolver: zodResolver(twoFactorStartSchema),
    defaultValues: { password: "" },
  })

  const confirmForm = useForm<z.infer<typeof totpCodeSchema>>({
    resolver: zodResolver(totpCodeSchema),
    defaultValues: { code: "" },
  })

  async function handleStartSetup(values: z.infer<typeof twoFactorStartSchema>) {
    setError(null)
    const response = await authClient.twoFactor.enable({
      ...(values.password.trim() ? { password: values.password } : {}),
      issuer: "ShipSwift",
    })
    if (response.error || !response.data) {
      setError(response.error?.message ?? "Unable to initialize authenticator setup.")
      return
    }

    const data = response.data as { totpURI?: string; backupCodes?: string[] }
    if (!data.totpURI) {
      setError("Authenticator setup did not return a TOTP URI.")
      return
    }

    if (data.backupCodes && data.backupCodes.length > 0) {
      sessionStorage.setItem(BACKUP_CODES_SESSION_KEY, JSON.stringify(data.backupCodes))
    }
    setTotpUri(data.totpURI)
  }

  async function handleConfirmCode(values: z.infer<typeof totpCodeSchema>) {
    setError(null)
    const response = await authClient.twoFactor.verifyTotp({
      code: values.code.trim(),
    })
    if (response.error) {
      setError(response.error.message ?? "Enter the 6-digit code from your authenticator app.")
      return
    }

    router.push(
      nextParam ? `/recovery-codes?next=${encodeURIComponent(nextParam)}` : "/recovery-codes",
    )
    router.refresh()
  }

  if (!totpUri) {
    return (
      <form
        onSubmit={startForm.handleSubmit(handleStartSetup)}
        className="flex flex-col gap-4"
        noValidate
      >
        <div className="flex items-start gap-3 rounded-lg border border-border bg-surface p-4 text-xs">
          <Shield className="mt-0.5 size-5 shrink-0 text-orange-text" aria-hidden="true" />
          <p className="text-muted-foreground">
            Enrolling authenticator two-factor authentication is mandatory for operations and
            finance staff and available to all ShipSwift customers.
          </p>
        </div>

        <FormTextField
          control={startForm.control}
          name="password"
          type="password"
          label="Account password (required for password-based accounts)"
          placeholder="Leave blank if using social sign-in only"
          className="py-2.5"
        />

        {error ? (
          <p
            role="alert"
            className="rounded-md bg-red-50 px-3 py-2 text-xs font-semibold text-destructive"
          >
            {error}
          </p>
        ) : null}

        <Button
          type="submit"
          disabled={startForm.formState.isSubmitting}
          className="min-h-12 w-full rounded-md px-5 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover"
        >
          <span>
            {startForm.formState.isSubmitting
              ? "Generating authenticator key..."
              : "Generate authenticator QR"}
          </span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </Button>
      </form>
    )
  }

  const secret = extractTotpSecret(totpUri)

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col items-center rounded-xl border border-border bg-surface p-6">
        <div className="rounded-lg bg-white p-3">
          <QRCode value={totpUri} size={172} />
        </div>
        {secret ? (
          <div className="mt-4 w-full text-center">
            <span className="text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
              Manual setup key
            </span>
            <code className="mt-1 block rounded border border-border bg-white px-3 py-2 font-mono text-xs font-bold break-all text-navy">
              {secret}
            </code>
          </div>
        ) : null}
      </div>

      <form
        onSubmit={confirmForm.handleSubmit(handleConfirmCode)}
        className="flex flex-col gap-4"
        noValidate
      >
        <FormTextField
          control={confirmForm.control}
          name="code"
          label="Enter 6-digit authenticator code to activate"
          inputMode="numeric"
          maxLength={6}
          placeholder="000000"
          className="py-2.5 tracking-widest"
        />

        {error ? (
          <p
            role="alert"
            className="rounded-md bg-red-50 px-3 py-2 text-xs font-semibold text-destructive"
          >
            {error}
          </p>
        ) : null}

        <Button
          type="submit"
          disabled={confirmForm.formState.isSubmitting}
          className="min-h-12 w-full rounded-md px-5 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover"
        >
          <span>
            {confirmForm.formState.isSubmitting
              ? "Verifying code..."
              : "Verify & enable two-factor"}
          </span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </Button>
      </form>
    </div>
  )
}

export function TwoFactorVerifyForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const nextParam = normalizeSafeNext(searchParams.get("next"))
  const [error, setError] = useState<string | null>(null)

  const form = useForm<z.infer<typeof totpCodeSchema>>({
    resolver: zodResolver(totpCodeSchema),
    defaultValues: { code: "" },
  })

  async function handleSubmit(values: z.infer<typeof totpCodeSchema>) {
    setError(null)
    const response = await authClient.twoFactor.verifyTotp({
      code: values.code.trim(),
    })
    if (response.error) {
      setError(response.error.message ?? "Invalid two-factor verification code.")
      return
    }
    const destination = await resolvePostAuthDestination(nextParam)
    router.push(destination)
    router.refresh()
  }

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={form.handleSubmit(handleSubmit)} className="flex flex-col gap-4" noValidate>
        <FormTextField
          control={form.control}
          name="code"
          label="6-digit verification code"
          inputMode="numeric"
          maxLength={6}
          placeholder="000000"
          className="py-2.5 tracking-widest"
        />
        {error ? (
          <p
            role="alert"
            className="rounded-md bg-red-50 px-3 py-2 text-xs font-semibold text-destructive"
          >
            {error}
          </p>
        ) : null}
        <Button
          type="submit"
          disabled={form.formState.isSubmitting}
          className="min-h-12 w-full rounded-md px-5 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover"
        >
          <span>{form.formState.isSubmitting ? "Verifying..." : "Verify session"}</span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </Button>
      </form>

      <Link
        href={nextParam ? `/recovery-code?next=${encodeURIComponent(nextParam)}` : "/recovery-code"}
        className="inline-flex items-center gap-2 text-xs font-bold text-navy hover:underline"
      >
        <span>Use a single-use backup recovery code</span>
        <ArrowRight className="size-3.5" aria-hidden="true" />
      </Link>
    </div>
  )
}

export function RecoveryCodesView() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const nextParam = normalizeSafeNext(searchParams.get("next"))

  const [codes, setCodes] = useState<string[] | null>(() => {
    if (typeof window === "undefined") {
      return null
    }
    const raw = sessionStorage.getItem(BACKUP_CODES_SESSION_KEY)
    if (!raw) {
      return null
    }
    sessionStorage.removeItem(BACKUP_CODES_SESSION_KEY)
    try {
      return JSON.parse(raw) as string[]
    } catch {
      return null
    }
  })
  const [error, setError] = useState<string | null>(null)

  const form = useForm<z.infer<typeof regenerateBackupCodesSchema>>({
    resolver: zodResolver(regenerateBackupCodesSchema),
    defaultValues: { password: "", confirmedReplace: false },
  })

  async function handleRegenerate(values: z.infer<typeof regenerateBackupCodesSchema>) {
    setError(null)
    const response = await authClient.twoFactor.generateBackupCodes({
      password: values.password || undefined,
    })
    if (response.error || !response.data) {
      setError(response.error?.message ?? "Unable to generate new backup codes.")
      return
    }
    setCodes(response.data.backupCodes)
    form.setValue("confirmedReplace", false)
  }

  return (
    <div className="flex flex-col gap-5">
      {codes && codes.length > 0 ? (
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-5">
          <div className="flex items-center gap-2 text-xs font-bold text-navy">
            <CheckCircle2 className="size-4 text-orange-text" aria-hidden="true" />
            <span>Save these single-use recovery codes securely</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {codes.map((code) => (
              <code
                key={code}
                className="rounded border border-border bg-white px-2.5 py-2 text-center font-mono text-xs font-bold text-navy"
              >
                {code}
              </code>
            ))}
          </div>
        </div>
      ) : (
        <p className="rounded-lg border border-border bg-surface p-4 text-xs text-muted-foreground">
          Existing backup codes are encrypted and cannot be viewed again. You can generate a fresh
          set below, which invalidates all unused previous codes.
        </p>
      )}

      <form
        onSubmit={form.handleSubmit(handleRegenerate)}
        className="flex flex-col gap-3 border-t border-border pt-4"
        noValidate
      >
        <FormTextField
          control={form.control}
          name="password"
          type="password"
          label="Confirm password to generate replacement codes"
          placeholder="Your account password"
        />
        <FormCheckboxField
          control={form.control}
          name="confirmedReplace"
          label="I understand generating new codes invalidates all previous recovery codes."
        />
        {error ? (
          <p role="alert" className="text-xs font-semibold text-destructive">
            {error}
          </p>
        ) : null}
        <Button
          type="submit"
          variant="outline"
          disabled={form.formState.isSubmitting}
          className="min-h-10 w-fit rounded-md px-4 text-xs font-bold text-navy"
        >
          {form.formState.isSubmitting ? "Generating codes..." : "Generate new backup codes"}
        </Button>
      </form>

      <Button
        type="button"
        onClick={() =>
          void resolvePostAuthDestination(nextParam).then((dest) => {
            router.push(dest)
            router.refresh()
          })
        }
        className="min-h-12 w-full rounded-md px-5 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover"
      >
        <span>Continue to workspace</span>
        <ArrowRight className="size-4" aria-hidden="true" />
      </Button>
    </div>
  )
}

export function RecoveryCodeForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const nextParam = normalizeSafeNext(searchParams.get("next"))
  const [error, setError] = useState<string | null>(null)

  const form = useForm<z.infer<typeof recoveryCodeSchema>>({
    resolver: zodResolver(recoveryCodeSchema),
    defaultValues: { code: "" },
  })

  async function handleSubmit(values: z.infer<typeof recoveryCodeSchema>) {
    setError(null)
    const response = await authClient.twoFactor.verifyBackupCode({
      code: values.code.trim(),
    })
    if (response.error) {
      setError(response.error.message ?? "Recovery code was invalid or already used.")
      return
    }
    const destination = await resolvePostAuthDestination(nextParam)
    router.push(destination)
    router.refresh()
  }

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={form.handleSubmit(handleSubmit)} className="flex flex-col gap-4" noValidate>
        <FormTextField
          control={form.control}
          name="code"
          label="Single-use recovery code"
          placeholder="Enter one unused backup code"
          className="py-2.5 font-mono"
        />
        {error ? (
          <p
            role="alert"
            className="rounded-md bg-red-50 px-3 py-2 text-xs font-semibold text-destructive"
          >
            {error}
          </p>
        ) : null}
        <Button
          type="submit"
          disabled={form.formState.isSubmitting}
          className="min-h-12 w-full rounded-md px-5 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover"
        >
          <span>
            {form.formState.isSubmitting ? "Verifying recovery code..." : "Verify recovery code"}
          </span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </Button>
      </form>
      <Link
        href={
          nextParam
            ? `/two-factor-verify?next=${encodeURIComponent(nextParam)}`
            : "/two-factor-verify"
        }
        className="inline-flex items-center gap-2 text-xs font-bold text-navy hover:underline"
      >
        <span>Use authenticator 6-digit code instead</span>
        <ArrowRight className="size-3.5" aria-hidden="true" />
      </Link>
    </div>
  )
}
