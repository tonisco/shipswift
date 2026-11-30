"use client"

import { ArrowRight, CheckCircle2, Users } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { type FormEvent, useEffect, useId, useState } from "react"

import { authClient } from "@/lib/auth-client"
import { WebApiError, webApiFetch } from "@/lib/client-api"
import {
  type MeResponseData,
  normalizeSafeNext,
  resolvePostAuthDestination,
} from "@/lib/post-auth-route"

function PasswordInput({
  label,
  name,
  value,
  onChange,
  autoComplete,
  placeholder = "At least 8 characters",
}: {
  readonly label: string
  readonly name: string
  readonly value: string
  readonly onChange: (value: string) => void
  readonly autoComplete: string
  readonly placeholder?: string
}) {
  const inputId = useId()
  const [visible, setVisible] = useState(false)
  return (
    <div>
      <label htmlFor={inputId} className="text-ink block text-xs font-bold">
        {label}
      </label>
      <div className="mt-1.5 flex items-center rounded-md border border-border bg-white focus-within:border-orange">
        <input
          id={inputId}
          name={name}
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          required
          minLength={8}
          maxLength={128}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          className="w-full bg-transparent px-3 py-2.5 text-sm font-normal outline-none"
        />
        <button
          type="button"
          onClick={() => setVisible((prev) => !prev)}
          className="hover:text-ink px-3 text-xs font-semibold text-muted-foreground"
        >
          {visible ? "Hide" : "Show"}
        </button>
      </div>
    </div>
  )
}

export function LoginForm({
  socialProviders,
}: {
  readonly socialProviders: { readonly google: boolean; readonly apple: boolean }
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const nextParam = normalizeSafeNext(searchParams.get("next"))

  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    setSubmitting(true)

    try {
      const response = await authClient.signIn.email({
        email: email.trim(),
        password,
      })

      if (response.error) {
        setError(response.error.message ?? "Sign-in failed. Check your email and password.")
        return
      }

      const data = response.data as { twoFactorRedirect?: boolean } | null
      if (data?.twoFactorRedirect) {
        router.push(
          nextParam
            ? `/two-factor-verify?next=${encodeURIComponent(nextParam)}`
            : "/two-factor-verify",
        )
        return
      }

      const destination = await resolvePostAuthDestination(nextParam)
      router.push(destination)
      router.refresh()
    } catch {
      setError("Unable to complete sign-in right now.")
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSocialSignIn(provider: "google" | "apple") {
    setError(null)
    const callbackURL = nextParam ?? "/client/settings"
    const res = await authClient.signIn.social({
      provider,
      callbackURL,
    })
    if (res.error) {
      setError(res.error.message ?? `Unable to start ${provider} sign-in.`)
    }
  }

  return (
    <div className="space-y-5">
      {socialProviders.google || socialProviders.apple ? (
        <div className="space-y-2.5 border-b border-border pb-5">
          {socialProviders.google ? (
            <button
              type="button"
              onClick={() => void handleSocialSignIn("google")}
              className="text-ink hover:bg-surface flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-border bg-white px-4 py-2 text-sm font-semibold"
            >
              Continue with Google
            </button>
          ) : null}
          {socialProviders.apple ? (
            <button
              type="button"
              onClick={() => void handleSocialSignIn("apple")}
              className="flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-navy px-4 py-2 text-sm font-semibold text-white"
            >
              Continue with Apple
            </button>
          ) : null}
        </div>
      ) : null}

      <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
        <label className="text-ink block text-xs font-bold">
          Work email
          <input
            name="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@company.com"
            className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2.5 text-sm font-normal"
          />
        </label>

        <PasswordInput
          label="Password"
          name="password"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
        />

        <div className="flex items-center justify-between text-xs">
          <Link href="/forgot-password" className="font-semibold text-navy hover:underline">
            Forgot password?
          </Link>
          <Link href="/signup" className="font-semibold text-orange-text hover:underline">
            Create an account
          </Link>
        </div>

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
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-orange px-5 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover disabled:opacity-60"
        >
          <span>{submitting ? "Signing in..." : "Sign in"}</span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </button>
      </form>
    </div>
  )
}

export function SignupForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const nextParam = normalizeSafeNext(searchParams.get("next"))

  const [name, setName] = useState("")
  const [email, setEmail] = useState(searchParams.get("email") ?? "")
  const [password, setPassword] = useState("")
  const [acceptedTerms, setAcceptedTerms] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pendingVerification, setPendingVerification] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!acceptedTerms) {
      setError("Accept the Terms of use and Privacy policy to create an account.")
      return
    }
    setError(null)
    setSubmitting(true)

    try {
      const response = await authClient.signUp.email({
        name: name.trim(),
        email: email.trim(),
        password,
        callbackURL: nextParam ?? "/onboarding",
      })
      if (response.error) {
        setError(response.error.message ?? "Unable to create account.")
        return
      }

      const data = response.data as { token?: string | null } | null
      if (data?.token) {
        const destination = await resolvePostAuthDestination(nextParam ?? "/onboarding")
        const onboardingTarget =
          destination === "/onboarding" && nextParam
            ? `/onboarding?next=${encodeURIComponent(nextParam)}`
            : destination
        router.push(onboardingTarget)
        router.refresh()
        return
      }
      setPendingVerification(true)
    } catch {
      setError("Unable to create account right now.")
    } finally {
      setSubmitting(false)
    }
  }

  if (pendingVerification) {
    return (
      <div className="bg-surface space-y-4 rounded-xl border border-border p-6">
        <div className="flex items-center gap-2 font-bold text-navy">
          <CheckCircle2 className="size-5 text-orange-text" aria-hidden="true" />
          <span>Check your email to verify your address</span>
        </div>
        <p className="text-sm text-muted-foreground">
          We sent a verification link to <strong>{email}</strong>. Open the link to verify your
          account before signing in.
        </p>
        <Link
          href={`/verify-email?email=${encodeURIComponent(email)}`}
          className="inline-flex min-h-11 items-center gap-2 rounded-md bg-navy px-4 py-2 text-xs font-bold text-white"
        >
          <span>Manage email verification</span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
    )
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
      <label className="text-ink block text-xs font-bold">
        Full name
        <input
          name="name"
          type="text"
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Your full name"
          className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2.5 text-sm font-normal"
        />
      </label>

      <label className="text-ink block text-xs font-bold">
        Work email
        <input
          name="email"
          type="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@company.com"
          className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2.5 text-sm font-normal"
        />
      </label>

      <PasswordInput
        label="Password"
        name="password"
        value={password}
        onChange={setPassword}
        autoComplete="new-password"
      />

      <label className="flex items-start gap-2.5 text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={acceptedTerms}
          onChange={(event) => setAcceptedTerms(event.target.checked)}
          className="mt-0.5 size-4 rounded border-border"
        />
        <span>
          I have read the{" "}
          <Link href="/terms" className="text-ink font-semibold underline">
            Terms
          </Link>{" "}
          and{" "}
          <Link href="/privacy" className="text-ink font-semibold underline">
            Privacy policy
          </Link>
          .
        </span>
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
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-orange px-5 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover disabled:opacity-60"
      >
        <span>{submitting ? "Creating account..." : "Create account"}</span>
        <ArrowRight className="size-4" aria-hidden="true" />
      </button>

      <p className="text-center text-xs text-muted-foreground">
        Already have an account?{" "}
        <Link href="/login" className="font-bold text-navy hover:underline">
          Sign in
        </Link>
      </p>
    </form>
  )
}

export function ForgotPasswordForm() {
  const [email, setEmail] = useState("")
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      const response = await authClient.requestPasswordReset({
        email: email.trim(),
        redirectTo: "/reset-password",
      })
      if (response.error) {
        setError(response.error.message ?? "Unable to send password reset email.")
        return
      }
      setSent(true)
    } finally {
      setSubmitting(false)
    }
  }

  if (sent) {
    return (
      <div className="bg-surface space-y-4 rounded-xl border border-border p-6 text-sm">
        <strong className="text-navy">Password reset link sent</strong>
        <p className="text-muted-foreground">
          If an account exists for <strong>{email}</strong>, a reset link has been sent to that
          address.
        </p>
        <Link
          href="/login"
          className="inline-block text-xs font-bold text-orange-text hover:underline"
        >
          Return to sign in
        </Link>
      </div>
    )
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
      <label className="text-ink block text-xs font-bold">
        Work email
        <input
          type="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@company.com"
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
        disabled={submitting}
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-orange px-5 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover"
      >
        <span>{submitting ? "Sending link..." : "Send reset link"}</span>
        <ArrowRight className="size-4" aria-hidden="true" />
      </button>
      <p className="text-center text-xs text-muted-foreground">
        Remembered your password?{" "}
        <Link href="/login" className="font-bold text-navy hover:underline">
          Sign in
        </Link>
      </p>
    </form>
  )
}

export function ResetPasswordForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const token = searchParams.get("token") ?? ""

  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!token) {
      setError("Password reset token is missing or expired.")
      return
    }
    if (password !== confirm) {
      setError("Passwords do not match.")
      return
    }
    setError(null)
    setSubmitting(true)

    try {
      const response = await authClient.resetPassword({
        newPassword: password,
        token,
      })
      if (response.error) {
        setError(response.error.message ?? "Unable to reset password.")
        return
      }
      setDone(true)
    } finally {
      setSubmitting(false)
    }
  }

  if (done) {
    return (
      <div className="bg-surface space-y-4 rounded-xl border border-border p-6 text-sm">
        <strong className="text-navy">Password updated</strong>
        <p className="text-muted-foreground">Sign in using your new password.</p>
        <button
          type="button"
          onClick={() => router.push("/login")}
          className="inline-flex min-h-11 items-center rounded-md bg-orange px-4 py-2 text-xs font-bold text-navy-deep"
        >
          Go to sign in
        </button>
      </div>
    )
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
      <PasswordInput
        label="New password"
        name="password"
        value={password}
        onChange={setPassword}
        autoComplete="new-password"
      />
      <PasswordInput
        label="Confirm new password"
        name="confirm"
        value={confirm}
        onChange={setConfirm}
        autoComplete="new-password"
        placeholder="Repeat your password"
      />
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
        <span>{submitting ? "Updating password..." : "Reset password"}</span>
        <ArrowRight className="size-4" aria-hidden="true" />
      </button>
    </form>
  )
}

export function VerifyEmailView() {
  const searchParams = useSearchParams()
  const token = searchParams.get("token")
  const initialEmail = searchParams.get("email") ?? ""

  const [email, setEmail] = useState(initialEmail)
  const [status, setStatus] = useState<"idle" | "verifying" | "verified" | "resent" | "error">(
    token ? "verifying" : "idle",
  )
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    if (!token) {
      return
    }
    void authClient.verifyEmail({ query: { token } }).then((res) => {
      if (res.error) {
        setStatus("error")
        setMessage(res.error.message ?? "Verification link is invalid or expired.")
      } else {
        setStatus("verified")
        setMessage("Your email address is verified. You can continue to your workspace.")
      }
    })
  }, [token])

  async function handleResend(event: FormEvent) {
    event.preventDefault()
    if (!email.trim()) {
      return
    }
    const res = await authClient.sendVerificationEmail({
      email: email.trim(),
      callbackURL: "/onboarding",
    })
    if (res.error) {
      setStatus("error")
      setMessage(res.error.message ?? "Unable to resend verification email.")
    } else {
      setStatus("resent")
      setMessage(`Verification email requested for ${email.trim()}.`)
    }
  }

  return (
    <div className="space-y-5">
      {status === "verifying" ? (
        <p className="text-sm text-muted-foreground">Verifying your email token...</p>
      ) : null}

      {message ? (
        <div
          role={status === "error" ? "alert" : "status"}
          className={`rounded-lg border p-4 text-sm ${
            status === "error"
              ? "border-red-200 bg-red-50 text-destructive"
              : "border-emerald-200 bg-emerald-50 text-emerald-950"
          }`}
        >
          {message}
        </div>
      ) : null}

      {status === "verified" ? (
        <Link
          href="/onboarding"
          className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-5 py-2.5 text-xs font-bold text-navy-deep"
        >
          <span>Continue to workspace setup</span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      ) : (
        <form onSubmit={(event) => void handleResend(event)} className="space-y-3">
          <label className="text-ink block text-xs font-bold">
            Resend verification email
            <input
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@company.com"
              className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2.5 text-sm font-normal"
            />
          </label>
          <button
            type="submit"
            className="inline-flex min-h-11 items-center gap-2 rounded-md bg-navy px-4 py-2 text-xs font-bold text-white"
          >
            <span>Send verification link</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </button>
        </form>
      )}
    </div>
  )
}

export function OnboardingWizard() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const nextParam = normalizeSafeNext(searchParams.get("next"))
  const [step, setStep] = useState<0 | 1 | 2>(0)
  const [name, setName] = useState("")
  const [country, setCountry] = useState("")
  const [addressLine1, setAddressLine1] = useState("")
  const [city, setCity] = useState("")
  const [primaryEmail, setPrimaryEmail] = useState("")
  const [defaultService, setDefaultService] = useState<
    "Ocean freight" | "Air freight" | "Road freight"
  >("Ocean freight")
  const [defaultVolume, setDefaultVolume] = useState("A few shipments a month")
  const [defaultLane, setDefaultLane] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    void webApiFetch<MeResponseData>("/me")
      .then((me) => {
        if (!primaryEmail) {
          setPrimaryEmail(me.user.email)
        }
      })
      .catch(() => undefined)
  }, [primaryEmail])

  async function handleFinish(event: FormEvent) {
    event.preventDefault()
    if (step < 2) {
      if (step === 0 && (!name.trim() || !country.trim())) {
        setError("Enter your business name and country before continuing.")
        return
      }
      setError(null)
      setStep((prev) => (prev + 1) as 0 | 1 | 2)
      return
    }

    setError(null)
    setSubmitting(true)
    try {
      await webApiFetch("/companies", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          country: country.trim(),
          addressLine1: addressLine1.trim() || null,
          city: city.trim() || null,
          primaryEmail: primaryEmail.trim() || null,
          defaultService,
          defaultVolume,
          defaultLane: defaultLane.trim() || null,
        }),
      })
      router.push(nextParam ?? "/client/settings/company")
      router.refresh()
    } catch (err) {
      if (err instanceof WebApiError && err.status === 401) {
        router.push("/login?next=/onboarding")
        return
      }
      setError(err instanceof WebApiError ? err.message : "Unable to create company workspace.")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-6">
      <ol aria-label="Business setup progress" className="grid grid-cols-3 gap-2 text-xs font-bold">
        {["1. Business", "2. Shipping", "3. Review"].map((label, index) => (
          <li
            key={label}
            aria-current={step === index ? "step" : undefined}
            className={`rounded-md px-3 py-2 text-center ${
              step === index ? "bg-navy text-white" : "bg-surface text-muted-foreground"
            }`}
          >
            {label}
          </li>
        ))}
      </ol>

      <form onSubmit={(event) => void handleFinish(event)} className="space-y-4">
        {step === 0 ? (
          <div className="space-y-3">
            <label className="text-ink block text-xs font-bold">
              Business name
              <input
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Northstar Home"
                className="mt-1 w-full rounded-md border border-border px-3 py-2.5 text-sm font-normal"
              />
            </label>
            <label className="text-ink block text-xs font-bold">
              Country
              <input
                required
                value={country}
                onChange={(event) => setCountry(event.target.value)}
                placeholder="United Kingdom"
                className="mt-1 w-full rounded-md border border-border px-3 py-2.5 text-sm font-normal"
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-ink block text-xs font-bold">
                City
                <input
                  value={city}
                  onChange={(event) => setCity(event.target.value)}
                  placeholder="London"
                  className="mt-1 w-full rounded-md border border-border px-3 py-2.5 text-sm font-normal"
                />
              </label>
              <label className="text-ink block text-xs font-bold">
                Primary company email
                <input
                  type="email"
                  value={primaryEmail}
                  onChange={(event) => setPrimaryEmail(event.target.value)}
                  className="mt-1 w-full rounded-md border border-border px-3 py-2.5 text-sm font-normal"
                />
              </label>
            </div>
            <label className="text-ink block text-xs font-bold">
              Business address
              <input
                value={addressLine1}
                onChange={(event) => setAddressLine1(event.target.value)}
                placeholder="Street and building"
                className="mt-1 w-full rounded-md border border-border px-3 py-2.5 text-sm font-normal"
              />
            </label>
          </div>
        ) : null}

        {step === 1 ? (
          <div className="space-y-3">
            <label className="text-ink block text-xs font-bold">
              Preferred freight service
              <select
                value={defaultService}
                onChange={(event) =>
                  setDefaultService(
                    event.target.value as "Ocean freight" | "Air freight" | "Road freight",
                  )
                }
                className="mt-1 w-full rounded-md border border-border px-3 py-2.5 text-sm font-normal"
              >
                <option value="Ocean freight">Ocean freight</option>
                <option value="Air freight">Air freight</option>
                <option value="Road freight">Road freight</option>
              </select>
            </label>
            <label className="text-ink block text-xs font-bold">
              Typical shipment cadence
              <select
                value={defaultVolume}
                onChange={(event) => setDefaultVolume(event.target.value)}
                className="mt-1 w-full rounded-md border border-border px-3 py-2.5 text-sm font-normal"
              >
                <option value="A few shipments a month">A few shipments a month</option>
                <option value="Weekly shipments">Weekly shipments</option>
                <option value="Daily shipments">Daily shipments</option>
              </select>
            </label>
            <label className="text-ink block text-xs font-bold">
              Primary shipping route
              <input
                value={defaultLane}
                onChange={(event) => setDefaultLane(event.target.value)}
                placeholder="e.g. Lagos to London"
                className="mt-1 w-full rounded-md border border-border px-3 py-2.5 text-sm font-normal"
              />
            </label>
          </div>
        ) : null}

        {step === 2 ? (
          <dl className="bg-surface space-y-2 rounded-lg border border-border p-4 text-xs">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Company</dt>
              <dd className="font-bold text-navy">{name}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Country</dt>
              <dd className="text-ink font-bold">{country}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Preferred service</dt>
              <dd className="text-ink font-bold">{defaultService}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Primary route</dt>
              <dd className="text-ink font-bold">{defaultLane || "Not specified"}</dd>
            </div>
          </dl>
        ) : null}

        {error ? (
          <p
            role="alert"
            className="rounded-md bg-red-50 px-3 py-2 text-xs font-semibold text-destructive"
          >
            {error}
          </p>
        ) : null}

        <div className="flex items-center justify-between gap-3 pt-2">
          {step > 0 ? (
            <button
              type="button"
              onClick={() => setStep((prev) => (prev - 1) as 0 | 1 | 2)}
              className="text-ink min-h-11 rounded-md border border-border px-4 py-2 text-xs font-bold"
            >
              Back
            </button>
          ) : (
            <span />
          )}

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-5 py-2.5 text-xs font-bold text-navy-deep hover:bg-orange-hover"
          >
            <span>
              {step < 2
                ? "Continue"
                : submitting
                  ? "Creating workspace..."
                  : "Create company workspace"}
            </span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </button>
        </div>
      </form>
    </div>
  )
}

export function AcceptInvitationView() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const inviteToken = searchParams.get("invite") ?? ""

  const [preview, setPreview] = useState<{
    readonly companyName: string
    readonly email: string
    readonly role: string
    readonly status: string
  } | null>(null)
  const [me, setMe] = useState<MeResponseData | null>(null)
  const [error, setError] = useState<string | null>(
    inviteToken ? null : "Missing invitation token.",
  )
  const [resultMessage, setResultMessage] = useState<string | null>(null)
  const [loading, setLoading] = useState(Boolean(inviteToken))

  useEffect(() => {
    if (!inviteToken) {
      return
    }

    void Promise.all([
      webApiFetch<{
        readonly companyName: string
        readonly email: string
        readonly role: string
        readonly status: string
      }>(`/invitations/preview?token=${encodeURIComponent(inviteToken)}`).catch((err) => {
        setError(err instanceof WebApiError ? err.message : "Invitation unavailable.")
        return null
      }),
      webApiFetch<MeResponseData>("/me").catch(() => null),
    ]).then(([inv, currentUser]) => {
      setPreview(inv)
      setMe(currentUser)
      setLoading(false)
    })
  }, [inviteToken])

  async function handleAccept() {
    setError(null)
    try {
      await webApiFetch("/invitations/accept", {
        method: "POST",
        body: JSON.stringify({ token: inviteToken }),
      })
      router.push("/client/settings/team")
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to accept invitation.")
    }
  }

  async function handleDecline() {
    setError(null)
    try {
      await webApiFetch("/invitations/decline", {
        method: "POST",
        body: JSON.stringify({ token: inviteToken }),
      })
      setResultMessage("Invitation declined. No company access was granted.")
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to decline invitation.")
    }
  }

  if (loading) {
    return <p className="text-sm text-muted-foreground">Loading invitation details...</p>
  }

  if (resultMessage) {
    return (
      <div className="bg-surface space-y-4 rounded-xl border border-border p-5 text-sm">
        <p className="text-ink">{resultMessage}</p>
        <Link href="/" className="inline-block text-xs font-bold text-orange-text hover:underline">
          Return to ShipSwift
        </Link>
      </div>
    )
  }

  if (!preview || preview.status !== "pending") {
    return (
      <div className="bg-surface space-y-4 rounded-xl border border-border p-5 text-sm">
        <strong className="text-navy">This invitation is unavailable</strong>
        <p className="text-muted-foreground">
          {error ??
            `This invitation link has status "${preview?.status ?? "unavailable"}". Ask your company administrator to send a fresh invitation.`}
        </p>
        <Link
          href="/contact"
          className="inline-block text-xs font-bold text-orange-text hover:underline"
        >
          Contact support
        </Link>
      </div>
    )
  }

  const returnPath = `/accept-invitation?invite=${encodeURIComponent(inviteToken)}`

  return (
    <div className="space-y-5">
      <div className="bg-surface flex items-start gap-3 rounded-xl border border-border p-4">
        <Users className="mt-0.5 size-5 text-orange-text" aria-hidden="true" />
        <div className="text-xs">
          <div className="font-bold text-navy">{preview.companyName}</div>
          <div className="mt-0.5 text-muted-foreground">
            Role: {preview.role === "customer_admin" ? "Company Administrator" : "Team Member"} ·
            Invited email: {preview.email}
          </div>
        </div>
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-md bg-red-50 px-3 py-2 text-xs font-semibold text-destructive"
        >
          {error}
        </p>
      ) : null}

      {me ? (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Signed in as <strong>{me.user.email}</strong>.
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => void handleAccept()}
              className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-5 py-2.5 text-xs font-bold text-navy-deep hover:bg-orange-hover"
            >
              <span>Accept invitation</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => void handleDecline()}
              className="text-ink inline-flex min-h-11 items-center rounded-md border border-border px-4 py-2.5 text-xs font-bold"
            >
              Decline
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Sign in or verify your email with <strong>{preview.email}</strong> to accept this
            company invitation.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link
              href={`/login?next=${encodeURIComponent(returnPath)}`}
              className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-5 py-2.5 text-xs font-bold text-navy-deep"
            >
              <span>Sign in to accept</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
            <Link
              href={`/signup?next=${encodeURIComponent(returnPath)}`}
              className="inline-flex min-h-11 items-center rounded-md bg-navy px-4 py-2.5 text-xs font-bold text-white"
            >
              Create account
            </Link>
          </div>
        </div>
      )}
    </div>
  )
}
