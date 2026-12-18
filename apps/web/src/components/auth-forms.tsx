"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { ArrowRight, CheckCircle2, Users } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useEffect, useState } from "react"
import { useForm } from "react-hook-form"
import { z } from "zod"

import { Button } from "@/components/ui/button"
import { FormCheckboxField, FormSelectField, FormTextField } from "@/components/ui/form-field"
import { SERVICE_MODES } from "@/contracts/common"
import { createCompanySchema } from "@/contracts/companies"
import { authClient } from "@/lib/auth-client"
import { WebApiError, webApiFetch } from "@/lib/client-api"
import {
  type MeResponseData,
  normalizeSafeNext,
  resolvePostAuthDestination,
} from "@/lib/post-auth-route"

const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid work email address."),
  password: z.string().min(1, "Enter your password."),
})

const signupSchema = z.object({
  name: z.string().trim().min(2, "Enter your full name."),
  email: z.string().trim().email("Enter a valid work email address."),
  password: z.string().min(8, "Password must be at least 8 characters.").max(128),
  acceptedTerms: z.boolean().refine((val) => val, {
    message: "Accept the Terms of use and Privacy policy to create an account.",
  }),
})

const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Enter a valid work email address."),
})

const resetPasswordSchema = z
  .object({
    password: z.string().min(8, "Password must be at least 8 characters.").max(128),
    confirm: z.string().min(8, "Confirm your new password."),
  })
  .refine((data) => data.password === data.confirm, {
    message: "Passwords do not match.",
    path: ["confirm"],
  })

const resendVerificationSchema = z.object({
  email: z.string().trim().email("Enter a valid work email address."),
})

const onboardingFormSchema = createCompanySchema

const SERVICE_OPTIONS = SERVICE_MODES.map((mode) => ({ value: mode, label: mode }))
const CADENCE_OPTIONS = [
  { value: "A few shipments a month", label: "A few shipments a month" },
  { value: "Weekly shipments", label: "Weekly shipments" },
  { value: "Daily shipments", label: "Daily shipments" },
] as const

export function LoginForm({
  socialProviders,
}: {
  readonly socialProviders: { readonly google: boolean; readonly apple: boolean }
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const nextParam = normalizeSafeNext(searchParams.get("next"))
  const [error, setError] = useState<string | null>(null)

  const form = useForm<z.infer<typeof loginSchema>>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  })

  async function handleSubmit(values: z.infer<typeof loginSchema>) {
    setError(null)
    try {
      const response = await authClient.signIn.email({
        email: values.email.trim(),
        password: values.password,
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
    <div className="flex flex-col gap-5">
      {socialProviders.google || socialProviders.apple ? (
        <div className="flex flex-col gap-2.5 border-b border-border pb-5">
          {socialProviders.google ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleSocialSignIn("google")}
              className="min-h-11 w-full rounded-md text-sm font-semibold text-ink hover:bg-surface"
            >
              Continue with Google
            </Button>
          ) : null}
          {socialProviders.apple ? (
            <Button
              type="button"
              variant="navy"
              onClick={() => void handleSocialSignIn("apple")}
              className="min-h-11 w-full rounded-md text-sm font-semibold"
            >
              Continue with Apple
            </Button>
          ) : null}
        </div>
      ) : null}

      <form onSubmit={form.handleSubmit(handleSubmit)} className="flex flex-col gap-4" noValidate>
        <FormTextField
          control={form.control}
          name="email"
          type="email"
          label="Work email"
          autoComplete="email"
          placeholder="you@company.com"
          className="py-2.5"
        />

        <FormTextField
          control={form.control}
          name="password"
          type="password"
          label="Password"
          autoComplete="current-password"
          placeholder="At least 8 characters"
          allowPasswordToggle
          className="py-2.5"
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

        <Button
          type="submit"
          disabled={form.formState.isSubmitting}
          className="min-h-12 w-full rounded-md px-5 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover"
        >
          <span>{form.formState.isSubmitting ? "Signing in..." : "Sign in"}</span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </Button>
      </form>
    </div>
  )
}

export function SignupForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const nextParam = normalizeSafeNext(searchParams.get("next"))

  const [error, setError] = useState<string | null>(null)
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<string | null>(null)

  const form = useForm<z.infer<typeof signupSchema>>({
    resolver: zodResolver(signupSchema),
    defaultValues: {
      name: "",
      email: searchParams.get("email") ?? "",
      password: "",
      acceptedTerms: false,
    },
  })

  async function handleSubmit(values: z.infer<typeof signupSchema>) {
    setError(null)
    try {
      const response = await authClient.signUp.email({
        name: values.name.trim(),
        email: values.email.trim(),
        password: values.password,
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
      setPendingVerificationEmail(values.email.trim())
    } catch {
      setError("Unable to create account right now.")
    }
  }

  if (pendingVerificationEmail) {
    return (
      <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-6">
        <div className="flex items-center gap-2 font-bold text-navy">
          <CheckCircle2 className="size-5 text-orange-text" aria-hidden="true" />
          <span>Check your email to verify your address</span>
        </div>
        <p className="text-sm text-muted-foreground">
          We sent a verification link to <strong>{pendingVerificationEmail}</strong>. Open the link
          to verify your account before signing in.
        </p>
        <Link
          href={`/verify-email?email=${encodeURIComponent(pendingVerificationEmail)}`}
          className="inline-flex min-h-11 items-center gap-2 rounded-md bg-navy px-4 py-2 text-xs font-bold text-white"
        >
          <span>Manage email verification</span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
    )
  }

  return (
    <form onSubmit={form.handleSubmit(handleSubmit)} className="flex flex-col gap-4" noValidate>
      <FormTextField
        control={form.control}
        name="name"
        label="Full name"
        placeholder="Your full name"
        className="py-2.5"
      />
      <FormTextField
        control={form.control}
        name="email"
        type="email"
        label="Work email"
        placeholder="you@company.com"
        className="py-2.5"
      />
      <FormTextField
        control={form.control}
        name="password"
        type="password"
        label="Password"
        autoComplete="new-password"
        placeholder="At least 8 characters"
        allowPasswordToggle
        className="py-2.5"
      />

      <FormCheckboxField
        control={form.control}
        name="acceptedTerms"
        label="I have read and accept the Terms and Privacy policy."
      />
      <p className="-mt-2 text-xs text-muted-foreground">
        Review{" "}
        <Link href="/terms" className="font-semibold text-ink underline">
          Terms
        </Link>{" "}
        and{" "}
        <Link href="/privacy" className="font-semibold text-ink underline">
          Privacy policy
        </Link>
        .
      </p>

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
        <span>{form.formState.isSubmitting ? "Creating account..." : "Create account"}</span>
        <ArrowRight className="size-4" aria-hidden="true" />
      </Button>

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
  const [sentEmail, setSentEmail] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const form = useForm<z.infer<typeof forgotPasswordSchema>>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
  })

  async function handleSubmit(values: z.infer<typeof forgotPasswordSchema>) {
    setError(null)
    const response = await authClient.requestPasswordReset({
      email: values.email.trim(),
      redirectTo: "/reset-password",
    })
    if (response.error) {
      setError(response.error.message ?? "Unable to send password reset email.")
      return
    }
    setSentEmail(values.email.trim())
  }

  if (sentEmail) {
    return (
      <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-6 text-sm">
        <strong className="text-navy">Password reset link sent</strong>
        <p className="text-muted-foreground">
          If an account exists for <strong>{sentEmail}</strong>, a reset link has been sent to that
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
    <form onSubmit={form.handleSubmit(handleSubmit)} className="flex flex-col gap-4" noValidate>
      <FormTextField
        control={form.control}
        name="email"
        type="email"
        label="Work email"
        placeholder="you@company.com"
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
        disabled={form.formState.isSubmitting}
        className="min-h-12 w-full rounded-md px-5 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover"
      >
        <span>{form.formState.isSubmitting ? "Sending link..." : "Send reset link"}</span>
        <ArrowRight className="size-4" aria-hidden="true" />
      </Button>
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
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const form = useForm<z.infer<typeof resetPasswordSchema>>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { password: "", confirm: "" },
  })

  async function handleSubmit(values: z.infer<typeof resetPasswordSchema>) {
    if (!token) {
      setError("Password reset token is missing or expired.")
      return
    }
    setError(null)
    const response = await authClient.resetPassword({
      newPassword: values.password,
      token,
    })
    if (response.error) {
      setError(response.error.message ?? "Unable to reset password.")
      return
    }
    setDone(true)
  }

  if (done) {
    return (
      <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-6 text-sm">
        <strong className="text-navy">Password updated</strong>
        <p className="text-muted-foreground">Sign in using your new password.</p>
        <Button
          type="button"
          onClick={() => router.push("/login")}
          className="min-h-11 w-fit rounded-md px-4 py-2 text-xs font-bold text-navy-deep"
        >
          Go to sign in
        </Button>
      </div>
    )
  }

  return (
    <form onSubmit={form.handleSubmit(handleSubmit)} className="flex flex-col gap-4" noValidate>
      <FormTextField
        control={form.control}
        name="password"
        type="password"
        label="New password"
        autoComplete="new-password"
        placeholder="At least 8 characters"
        allowPasswordToggle
        className="py-2.5"
      />
      <FormTextField
        control={form.control}
        name="confirm"
        type="password"
        label="Confirm new password"
        autoComplete="new-password"
        placeholder="Repeat your password"
        allowPasswordToggle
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
        disabled={form.formState.isSubmitting}
        className="min-h-12 w-full rounded-md px-5 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover"
      >
        <span>{form.formState.isSubmitting ? "Updating password..." : "Reset password"}</span>
        <ArrowRight className="size-4" aria-hidden="true" />
      </Button>
    </form>
  )
}

export function VerifyEmailView() {
  const searchParams = useSearchParams()
  const token = searchParams.get("token")
  const initialEmail = searchParams.get("email") ?? ""

  const [status, setStatus] = useState<"idle" | "verifying" | "verified" | "resent" | "error">(
    token ? "verifying" : "idle",
  )
  const [message, setMessage] = useState<string | null>(null)

  const form = useForm<z.infer<typeof resendVerificationSchema>>({
    resolver: zodResolver(resendVerificationSchema),
    defaultValues: { email: initialEmail },
  })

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

  async function handleResend(values: z.infer<typeof resendVerificationSchema>) {
    const res = await authClient.sendVerificationEmail({
      email: values.email.trim(),
      callbackURL: "/onboarding",
    })
    if (res.error) {
      setStatus("error")
      setMessage(res.error.message ?? "Unable to resend verification email.")
    } else {
      setStatus("resent")
      setMessage(`Verification email requested for ${values.email.trim()}.`)
    }
  }

  return (
    <div className="flex flex-col gap-5">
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
        <form onSubmit={form.handleSubmit(handleResend)} className="flex flex-col gap-3" noValidate>
          <FormTextField
            control={form.control}
            name="email"
            type="email"
            label="Resend verification email"
            placeholder="you@company.com"
            className="py-2.5"
          />
          <Button
            type="submit"
            variant="navy"
            disabled={form.formState.isSubmitting}
            className="min-h-11 w-fit rounded-md px-4 text-xs font-bold"
          >
            <span>Send verification link</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </Button>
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
  const [error, setError] = useState<string | null>(null)

  const form = useForm<
    z.input<typeof onboardingFormSchema>,
    unknown,
    z.output<typeof onboardingFormSchema>
  >({
    resolver: zodResolver(onboardingFormSchema),
    defaultValues: {
      name: "",
      country: "",
      addressLine1: "",
      city: "",
      primaryEmail: "",
      defaultService: "Ocean freight",
      defaultVolume: "A few shipments a month",
      defaultLane: "",
    },
  })

  useEffect(() => {
    void webApiFetch<MeResponseData>("/me")
      .then((me) => {
        if (!form.getValues("primaryEmail")) {
          form.setValue("primaryEmail", me.user.email)
        }
      })
      .catch(() => undefined)
  }, [form])

  async function handleNextStep() {
    setError(null)
    if (step === 0) {
      const ok = await form.trigger(["name", "country", "primaryEmail"])
      if (!ok) {
        setError("Enter your business name and country before continuing.")
        return
      }
      setStep(1)
      return
    }
    if (step === 1) {
      setStep(2)
    }
  }

  async function handleFinish(values: z.output<typeof onboardingFormSchema>) {
    setError(null)
    try {
      await webApiFetch("/companies", {
        method: "POST",
        body: JSON.stringify({
          ...values,
          addressLine1: values.addressLine1 || null,
          city: values.city || null,
          primaryEmail: values.primaryEmail || null,
          defaultLane: values.defaultLane || null,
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
    }
  }

  const previewValues = form.watch()

  return (
    <div className="flex flex-col gap-6">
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

      <form
        onSubmit={
          step < 2
            ? (event) => {
                event.preventDefault()
                void handleNextStep()
              }
            : form.handleSubmit(handleFinish)
        }
        className="flex flex-col gap-4"
        noValidate
      >
        {step === 0 ? (
          <div className="flex flex-col gap-3">
            <FormTextField
              control={form.control}
              name="name"
              label="Business name"
              placeholder="Northstar Home"
              className="py-2.5"
            />
            <FormTextField
              control={form.control}
              name="country"
              label="Country"
              placeholder="United Kingdom"
              className="py-2.5"
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <FormTextField
                control={form.control}
                name="city"
                label="City"
                placeholder="London"
                className="py-2.5"
              />
              <FormTextField
                control={form.control}
                name="primaryEmail"
                type="email"
                label="Primary company email"
                className="py-2.5"
              />
            </div>
            <FormTextField
              control={form.control}
              name="addressLine1"
              label="Business address"
              placeholder="Street and building"
              className="py-2.5"
            />
          </div>
        ) : null}

        {step === 1 ? (
          <div className="flex flex-col gap-3">
            <FormSelectField
              control={form.control}
              name="defaultService"
              label="Preferred freight service"
              options={SERVICE_OPTIONS}
            />
            <FormSelectField
              control={form.control}
              name="defaultVolume"
              label="Typical shipment cadence"
              options={CADENCE_OPTIONS}
            />
            <FormTextField
              control={form.control}
              name="defaultLane"
              label="Primary shipping route"
              placeholder="e.g. Lagos to London"
              className="py-2.5"
            />
          </div>
        ) : null}

        {step === 2 ? (
          <dl className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4 text-xs">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Company</dt>
              <dd className="font-bold text-navy">{previewValues.name}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Country</dt>
              <dd className="font-bold text-ink">{previewValues.country}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Preferred service</dt>
              <dd className="font-bold text-ink">{previewValues.defaultService}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Primary route</dt>
              <dd className="font-bold text-ink">{previewValues.defaultLane || "Not specified"}</dd>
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
            <Button
              type="button"
              variant="outline"
              onClick={() => setStep((prev) => (prev - 1) as 0 | 1 | 2)}
              className="min-h-11 rounded-md px-4 text-xs font-bold text-ink"
            >
              Back
            </Button>
          ) : (
            <span />
          )}

          <Button
            type="submit"
            disabled={form.formState.isSubmitting}
            className="min-h-11 rounded-md px-5 py-2.5 text-xs font-bold text-navy-deep hover:bg-orange-hover"
          >
            <span>
              {step < 2
                ? "Continue"
                : form.formState.isSubmitting
                  ? "Creating workspace..."
                  : "Create company workspace"}
            </span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </Button>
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
      <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-5 text-sm">
        <p className="text-ink">{resultMessage}</p>
        <Link href="/" className="inline-block text-xs font-bold text-orange-text hover:underline">
          Return to ShipSwift
        </Link>
      </div>
    )
  }

  if (!preview || preview.status !== "pending") {
    return (
      <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-5 text-sm">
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
    <div className="flex flex-col gap-5">
      <div className="flex items-start gap-3 rounded-xl border border-border bg-surface p-4">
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
        <div className="flex flex-col gap-3">
          <p className="text-xs text-muted-foreground">
            Signed in as <strong>{me.user.email}</strong>.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              onClick={() => void handleAccept()}
              className="min-h-11 rounded-md px-5 py-2.5 text-xs font-bold text-navy-deep hover:bg-orange-hover"
            >
              <span>Accept invitation</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleDecline()}
              className="min-h-11 rounded-md px-4 py-2.5 text-xs font-bold text-ink"
            >
              Decline
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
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
