import { z } from "zod"

import { getServerEnv } from "../config/env"
import type { PaymentGateway } from "../modules/billing/application/ports"
import { FlutterwavePaymentGateway } from "../modules/billing/infrastructure/flutterwave-payment-gateway"
import { PaystackPaymentGateway } from "../modules/billing/infrastructure/paystack-payment-gateway"
import {
  DisabledPaymentGateway,
  SandboxPaymentGateway,
  signSandboxWebhook,
} from "../modules/billing/infrastructure/sandbox-payment-gateway"
import { StripePaymentGateway } from "../modules/billing/infrastructure/stripe-payment-gateway"
import { ConflictError } from "../modules/identity/domain/errors"

export { signSandboxWebhook }
export function isSandboxGatewayPermittedInEnv(env: ReturnType<typeof getServerEnv>): boolean {
  if (env.NODE_ENV !== "production") {
    return true
  }
  const host = new URL(env.APP_URL).hostname
  return env.ALLOW_LOCAL_SANDBOX_E2E === "true" && (host === "localhost" || host === "127.0.0.1")
}

export function createSandboxPaymentGateway(
  options: { readonly allowWhenInactiveProvider?: boolean } = {},
): SandboxPaymentGateway | null {
  const env = getServerEnv()
  if (!isSandboxGatewayPermittedInEnv(env)) {
    return null
  }
  if (!options.allowWhenInactiveProvider && env.PAYMENT_PROVIDER !== "sandbox") {
    return null
  }
  return new SandboxPaymentGateway({
    appUrl: env.APP_URL,
    webhookSecret:
      env.SANDBOX_PAYMENT_WEBHOOK_SECRET ?? env.BETTER_AUTH_SECRET ?? "sandbox-dev-secret",
    rootDir: env.SANDBOX_PAYMENT_DIR,
  })
}

const credentials = z.object({ providerAccountId: z.string().min(1), secretKey: z.string().min(1) })
const historicalAccounts = z.array(
  z.discriminatedUnion("provider", [
    credentials.extend({ provider: z.literal("stripe"), webhookSecret: z.string().min(1) }),
    credentials.extend({ provider: z.literal("paystack") }),
    credentials.extend({ provider: z.literal("flutterwave"), webhookHash: z.string().min(1) }),
  ]),
)

export function createPaymentGatewayForProvider(
  provider: string,
  accountId?: string,
): PaymentGateway {
  const active = currentGateway(provider)
  if (!accountId) return active
  if (
    active.provider === provider &&
    active.providerAccountId === accountId &&
    accountId !== "unconfigured"
  )
    return active
  const registry = getServerEnv().PAYMENT_ACCOUNTS_JSON
  if (registry) {
    let accounts
    try {
      accounts = historicalAccounts.parse(JSON.parse(registry))
    } catch {
      throw new ConflictError(
        "Invalid payment account configuration.",
        "payment_account_configuration",
      )
    }
    const matching = accounts.filter(
      (a) => a.provider === provider && a.providerAccountId === accountId,
    )
    const entry = matching[0]
    if (entry && matching.length === 1) {
      switch (entry.provider) {
        case "stripe":
          return new StripePaymentGateway(entry)
        case "paystack":
          return new PaystackPaymentGateway(entry)
        case "flutterwave":
          return new FlutterwavePaymentGateway(entry)
      }
    }
  }
  throw new ConflictError(
    "The original payment account is not configured.",
    "payment_account_unavailable",
  )
}

function currentGateway(provider: string): PaymentGateway {
  const env = getServerEnv()

  if (provider === "stripe") {
    if (!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET) {
      return new DisabledPaymentGateway(
        "stripe",
        "STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET are required.",
      )
    }
    return new StripePaymentGateway({
      secretKey: env.STRIPE_SECRET_KEY,
      webhookSecret: env.STRIPE_WEBHOOK_SECRET,
      providerAccountId: env.STRIPE_ACCOUNT_ID,
    })
  }

  if (provider === "paystack") {
    if (!env.PAYSTACK_SECRET_KEY) {
      return new DisabledPaymentGateway("paystack", "PAYSTACK_SECRET_KEY is not configured.")
    }
    return new PaystackPaymentGateway({
      secretKey: env.PAYSTACK_SECRET_KEY,
      providerAccountId: env.PAYSTACK_ACCOUNT_ID,
    })
  }

  if (provider === "flutterwave") {
    if (!env.FLUTTERWAVE_SECRET_KEY || !env.FLUTTERWAVE_WEBHOOK_HASH) {
      return new DisabledPaymentGateway(
        "flutterwave",
        "FLUTTERWAVE_SECRET_KEY and FLUTTERWAVE_WEBHOOK_HASH are required.",
      )
    }
    return new FlutterwavePaymentGateway({
      secretKey: env.FLUTTERWAVE_SECRET_KEY,
      webhookHash: env.FLUTTERWAVE_WEBHOOK_HASH,
      providerAccountId: env.FLUTTERWAVE_ACCOUNT_ID,
    })
  }

  if (provider === "sandbox") {
    const sandbox = createSandboxPaymentGateway({ allowWhenInactiveProvider: true })
    if (!sandbox) {
      return new DisabledPaymentGateway(
        "sandbox",
        "Sandbox payment gateway is unavailable in production.",
      )
    }
    return sandbox
  }

  return new DisabledPaymentGateway(
    "none",
    "Online payments are not configured (set PAYMENT_PROVIDER=stripe|paystack|flutterwave).",
  )
}

export function createDefaultPaymentGateway(): PaymentGateway {
  const env = getServerEnv()
  return createPaymentGatewayForProvider(env.PAYMENT_PROVIDER)
}
