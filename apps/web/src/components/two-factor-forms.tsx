"use client"

import { ArrowRight, CheckCircle2, Shield } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { type FormEvent, useState } from "react"
import QRCode from "react-qr-code"

import { authClient } from "@/lib/auth-client"
import { normalizeSafeNext, resolvePostAuthDestination } from "@/lib/post-auth-route"

const BACKUP_CODES_SESSION_KEY = "shipswift-pending-backup-codes"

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

  const [password, setPassword] = useState("")
  const [totpUri, setTotpUri] = useState<string | null>(null)
  const [verificationCode, setVerificationCode] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleStartSetup(event: FormEvent) {
    event.preventDefault()
    setError(null)
    setBusy(true)

    try {
      const response = await authClient.twoFactor.enable({
        ...(password.trim() ? { password } : {}),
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
    } finally {
      setBusy(false)
    }
  }

  async function handleConfirmCode(event: FormEvent) {
    event.preventDefault()
    setError(null)
    setBusy(true)

    try {
      const response = await authClient.twoFactor.verifyTotp({
        code: verificationCode.trim(),
      })
      if (response.error) {
        setError(response.error.message ?? "Enter the 6-digit code from your authenticator app.")
        return
      }

      router.push(
        nextParam ? `/recovery-codes?next=${encodeURIComponent(nextParam)}` : "/recovery-codes",
      )
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  if (!totpUri) {
    return (
      <form onSubmit={(event) => void handleStartSetup(event)} className="space-y-4">
        <div className="flex items-start gap-3 rounded-lg border border-border bg-surface p-4 text-xs">
          <Shield className="mt-0.5 size-5 shrink-0 text-orange-text" aria-hidden="true" />
          <p className="text-muted-foreground">
            Enrolling authenticator two-factor authentication is mandatory for operations and
            finance staff and available to all ShipSwift customers.
          </p>
        </div>

        <label className="block text-xs font-bold text-ink">
          Account password (required for password-based accounts)
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="Leave blank if using social sign-in only"
            className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2.5 text-sm font-normal"
          />
        </label>

        {error ? (
          <p
            role="alert"
            className="rounded-md bg-red-50 px-3 py-2 text-xs font-semibold text-destructive"
          >
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={busy}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-orange px-5 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover"
        >
          <span>{busy ? "Generating authenticator key..." : "Generate authenticator QR"}</span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </button>
      </form>
    )
  }

  const secret = extractTotpSecret(totpUri)

  return (
    <div className="space-y-5">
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

      <form onSubmit={(event) => void handleConfirmCode(event)} className="space-y-4">
        <label className="block text-xs font-bold text-ink">
          Enter 6-digit authenticator code to activate
          <input
            type="text"
            inputMode="numeric"
            required
            pattern="[0-9]{6}"
            minLength={6}
            maxLength={6}
            value={verificationCode}
            onChange={(event) => setVerificationCode(event.target.value)}
            placeholder="000000"
            className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2.5 text-sm font-normal tracking-widest"
          />
        </label>

        {error ? (
          <p
            role="alert"
            className="rounded-md bg-red-50 px-3 py-2 text-xs font-semibold text-destructive"
          >
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={busy}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-orange px-5 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover"
        >
          <span>{busy ? "Verifying code..." : "Verify & enable two-factor"}</span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </button>
      </form>
    </div>
  )
}

export function TwoFactorVerifyForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const nextParam = normalizeSafeNext(searchParams.get("next"))

  const [code, setCode] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      const response = await authClient.twoFactor.verifyTotp({
        code: code.trim(),
      })
      if (response.error) {
        setError(response.error.message ?? "Invalid two-factor verification code.")
        return
      }
      const destination = await resolvePostAuthDestination(nextParam)
      router.push(destination)
      router.refresh()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-4">
      <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
        <label className="block text-xs font-bold text-ink">
          6-digit verification code
          <input
            type="text"
            inputMode="numeric"
            required
            minLength={6}
            maxLength={6}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="000000"
            className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2.5 text-sm font-normal tracking-widest"
          />
        </label>
        {error ? (
          <p
            role="alert"
            className="rounded-md bg-red-50 px-3 py-2 text-xs font-semibold text-destructive"
          >
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={submitting}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-orange px-5 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover"
        >
          <span>{submitting ? "Verifying..." : "Verify session"}</span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </button>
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
  const [password, setPassword] = useState("")
  const [confirmedReplace, setConfirmedReplace] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleRegenerate(event: FormEvent) {
    event.preventDefault()
    if (!confirmedReplace) {
      setError("Confirm invalidation of all existing backup codes before generating new ones.")
      return
    }
    setError(null)
    setBusy(true)

    try {
      const response = await authClient.twoFactor.generateBackupCodes({
        password: password || undefined,
      })
      if (response.error || !response.data) {
        setError(response.error?.message ?? "Unable to generate new backup codes.")
        return
      }
      setCodes(response.data.backupCodes)
      setConfirmedReplace(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      {codes && codes.length > 0 ? (
        <div className="space-y-3 rounded-xl border border-border bg-surface p-5">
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
        onSubmit={(event) => void handleRegenerate(event)}
        className="space-y-3 border-t border-border pt-4"
      >
        <label className="block text-xs font-bold text-ink">
          Confirm password to generate replacement codes
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="Your account password"
            className="mt-1 w-full rounded-md border border-border bg-white px-3 py-2 text-sm font-normal"
          />
        </label>
        <label className="flex items-start gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={confirmedReplace}
            onChange={(event) => setConfirmedReplace(event.target.checked)}
            className="mt-0.5 size-4"
          />
          <span>I understand generating new codes invalidates all previous recovery codes.</span>
        </label>
        {error ? (
          <p role="alert" className="text-xs font-semibold text-destructive">
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={busy}
          className="inline-flex min-h-10 items-center rounded-md border border-border bg-white px-4 py-2 text-xs font-bold text-navy hover:bg-surface"
        >
          {busy ? "Generating codes..." : "Generate new backup codes"}
        </button>
      </form>

      <button
        type="button"
        onClick={() =>
          void resolvePostAuthDestination(nextParam).then((dest) => {
            router.push(dest)
            router.refresh()
          })
        }
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-orange px-5 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover"
      >
        <span>Continue to workspace</span>
        <ArrowRight className="size-4" aria-hidden="true" />
      </button>
    </div>
  )
}

export function RecoveryCodeForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const nextParam = normalizeSafeNext(searchParams.get("next"))

  const [code, setCode] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      const response = await authClient.twoFactor.verifyBackupCode({
        code: code.trim(),
      })
      if (response.error) {
        setError(response.error.message ?? "Recovery code was invalid or already used.")
        return
      }
      const destination = await resolvePostAuthDestination(nextParam)
      router.push(destination)
      router.refresh()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-4">
      <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
        <label className="block text-xs font-bold text-ink">
          Single-use recovery code
          <input
            type="text"
            required
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="Enter one unused backup code"
            className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2.5 font-mono text-sm"
          />
        </label>
        {error ? (
          <p
            role="alert"
            className="rounded-md bg-red-50 px-3 py-2 text-xs font-semibold text-destructive"
          >
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={submitting}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-orange px-5 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover"
        >
          <span>{submitting ? "Verifying recovery code..." : "Verify recovery code"}</span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </button>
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
