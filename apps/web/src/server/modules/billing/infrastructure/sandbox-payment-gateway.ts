import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"

import {
  AuthorizationError,
  ConflictError,
  UnauthenticatedError,
  ValidationError,
} from "../../identity/domain/errors"
import type {
  GatewayCheckoutSessionResult,
  GatewayPaymentStatusResult,
  GatewayRefundResult,
  GatewayWebhookParsedEvent,
  PaymentGateway,
} from "../application/ports"
import type { PaymentAttemptStatus } from "../domain/billing"

export interface SandboxSessionRecord {
  readonly sessionId: string
  readonly paymentAttemptId: string
  readonly providerPaymentId: string
  readonly amountMinor: number
  readonly currency: string
  readonly invoiceId: string
  readonly invoiceNumber: string
  readonly status: PaymentAttemptStatus
  readonly failureCode: string | null
  readonly failureMessage: string | null
  readonly returnUrl: string
  readonly cancelUrl: string
  readonly settledAt: string | null
}

export interface SandboxRefundRecord {
  readonly providerRefundId: string
  readonly refundTransactionId: string
  readonly providerPaymentId: string
  readonly amountMinor: number
  readonly currency: string
  readonly status: "pending" | "succeeded" | "failed"
  readonly settledAt: string | null
}

export function signSandboxWebhook(rawBody: string, secret: string, timestampSec?: number): string {
  const ts = timestampSec ?? Math.floor(Date.now() / 1000)
  const sig = createHmac("sha256", secret).update(`${ts}.${rawBody}`).digest("hex")
  return `t=${ts},v1=${sig}`
}

export class DisabledPaymentGateway implements PaymentGateway {
  readonly provider: "stripe" | "paystack" | "flutterwave" | "sandbox"
  readonly providerAccountId = "unconfigured"
  private readonly reasonMessage: string

  constructor(
    provider: "stripe" | "paystack" | "flutterwave" | "sandbox" | "none" = "stripe",
    reasonMessage = "Online payment provider is not configured. Configure PAYMENT_PROVIDER or record a verified bank settlement.",
  ) {
    this.provider = provider === "none" ? "stripe" : provider
    this.reasonMessage = reasonMessage
  }

  async createCheckoutSession(): Promise<GatewayCheckoutSessionResult> {
    throw new ConflictError(this.reasonMessage, "payment_provider_not_configured")
  }

  async fetchPaymentStatus(): Promise<GatewayPaymentStatusResult> {
    throw new ConflictError(this.reasonMessage, "payment_provider_not_configured")
  }

  async createRefund(): Promise<GatewayRefundResult> {
    throw new ConflictError(this.reasonMessage, "payment_provider_not_configured")
  }

  async fetchRefundStatus(): Promise<GatewayRefundResult> {
    throw new ConflictError(this.reasonMessage, "payment_provider_not_configured")
  }

  verifyAndParseWebhook(): GatewayWebhookParsedEvent {
    throw new AuthorizationError(this.reasonMessage, "payment_provider_not_configured")
  }
}

/**
 * Non-production sandbox payment gateway adapter for local verification and Playwright E2E tests.
 * Uses HMAC-SHA256 webhooks and persists external provider session state outside database tables
 * so return/cancel redirects never fake payment confirmation.
 */
export class SandboxPaymentGateway implements PaymentGateway {
  readonly provider = "sandbox" as const
  readonly providerAccountId = "sandbox-default"
  private readonly rootDir: string
  private readonly appUrl: string
  private readonly webhookSecret: string

  constructor(config: {
    readonly rootDir?: string
    readonly appUrl: string
    readonly webhookSecret: string
  }) {
    this.rootDir =
      config.rootDir ?? path.resolve(process.cwd(), ".data", "shipswift-sandbox-payments")
    this.appUrl = config.appUrl.replace(/\/+$/, "")
    this.webhookSecret = config.webhookSecret
  }

  private resolveSafePath(kind: "sessions" | "refunds", id: string): string {
    const safeId = id.replace(/[^a-zA-Z0-9._-]+/g, "-")
    return path.resolve(this.rootDir, kind, `${safeId}.json`)
  }

  async readSession(sessionId: string): Promise<SandboxSessionRecord | null> {
    try {
      const content = await readFile(this.resolveSafePath("sessions", sessionId), "utf8")
      return JSON.parse(content) as SandboxSessionRecord
    } catch {
      return null
    }
  }

  async writeSession(record: SandboxSessionRecord): Promise<void> {
    const target = this.resolveSafePath("sessions", record.sessionId)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, JSON.stringify(record, null, 2), "utf8")
  }

  async readRefund(providerRefundId: string): Promise<SandboxRefundRecord | null> {
    try {
      const content = await readFile(this.resolveSafePath("refunds", providerRefundId), "utf8")
      return JSON.parse(content) as SandboxRefundRecord
    } catch {
      return null
    }
  }

  async writeRefund(record: SandboxRefundRecord): Promise<void> {
    const target = this.resolveSafePath("refunds", record.providerRefundId)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, JSON.stringify(record, null, 2), "utf8")
  }

  async createCheckoutSession(input: {
    readonly paymentAttemptId: string
    readonly reference: string
    readonly invoiceId: string
    readonly invoiceNumber: string
    readonly companyId: string
    readonly customerEmail: string | null
    readonly amountMinor: number
    readonly currency: string
    readonly returnUrl: string
    readonly cancelUrl: string
    readonly idempotencyKey: string
  }): Promise<GatewayCheckoutSessionResult> {
    const sessionId = `sbx_sess_${randomUUID().replace(/-/g, "").slice(0, 18)}`
    const providerPaymentId = `sbx_pay_${randomUUID().replace(/-/g, "").slice(0, 18)}`
    await this.writeSession({
      sessionId,
      paymentAttemptId: input.paymentAttemptId,
      providerPaymentId,
      amountMinor: input.amountMinor,
      currency: input.currency,
      invoiceId: input.invoiceId,
      invoiceNumber: input.invoiceNumber,
      status: "pending",
      failureCode: null,
      failureMessage: null,
      returnUrl: input.returnUrl,
      cancelUrl: input.cancelUrl,
      settledAt: null,
    })

    return {
      provider: "sandbox",
      providerAccountId: this.providerAccountId,
      providerSessionId: sessionId,
      providerPaymentId,
      checkoutUrl: `${this.appUrl}/api/v1/payments/sandbox-checkout?sessionId=${encodeURIComponent(sessionId)}`,
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    }
  }

  async fetchPaymentStatus(input: {
    readonly paymentAttemptId: string
    readonly providerSessionId: string
    readonly providerPaymentId: string | null
  }): Promise<GatewayPaymentStatusResult> {
    const session = await this.readSession(input.providerSessionId)
    if (!session) {
      return {
        status: "pending",
        providerPaymentId: input.providerPaymentId,
        amountMinor: null,
        currency: null,
        failureCode: null,
        failureMessage: null,
        settledAt: null,
        rawPayload: { sessionId: input.providerSessionId, found: false },
      }
    }

    return {
      status: session.status,
      providerPaymentId: session.providerPaymentId,
      amountMinor: session.amountMinor,
      currency: session.currency,
      failureCode: session.failureCode,
      failureMessage: session.failureMessage,
      settledAt: session.settledAt ? new Date(session.settledAt) : null,
      rawPayload: session as unknown as Record<string, unknown>,
    }
  }

  async createRefund(input: {
    readonly refundRequestId: string
    readonly refundTransactionId: string
    readonly paymentAttemptId: string
    readonly providerPaymentId: string
    readonly amountMinor: number
    readonly currency: string
    readonly reason: string
    readonly idempotencyKey: string
  }): Promise<GatewayRefundResult> {
    const providerRefundId = `sbx_rfd_${randomUUID().replace(/-/g, "").slice(0, 18)}`
    const settledAt = new Date().toISOString()
    await this.writeRefund({
      providerRefundId,
      refundTransactionId: input.refundTransactionId,
      providerPaymentId: input.providerPaymentId,
      amountMinor: input.amountMinor,
      currency: input.currency,
      status: "succeeded",
      settledAt,
    })

    return {
      providerRefundId,
      status: "succeeded",
      amountMinor: input.amountMinor,
      currency: input.currency,
      failureCode: null,
      failureMessage: null,
      settledAt: new Date(settledAt),
      rawPayload: {
        providerRefundId,
        status: "succeeded",
        amountMinor: input.amountMinor,
        currency: input.currency,
      },
    }
  }

  async fetchRefundStatus(input: {
    readonly refundTransactionId: string
    readonly providerRefundId: string
  }): Promise<GatewayRefundResult> {
    const rec = await this.readRefund(input.providerRefundId)
    if (!rec) {
      return {
        providerRefundId: input.providerRefundId,
        status: "pending",
        amountMinor: 0,
        currency: "USD",
        failureCode: null,
        failureMessage: null,
        settledAt: null,
        rawPayload: { providerRefundId: input.providerRefundId, found: false },
      }
    }
    return {
      providerRefundId: rec.providerRefundId,
      linkedRefundTransactionId: rec.refundTransactionId,
      status: rec.status,
      amountMinor: rec.amountMinor,
      currency: rec.currency,
      failureCode: null,
      failureMessage: null,
      settledAt: rec.settledAt ? new Date(rec.settledAt) : null,
      rawPayload: rec as unknown as Record<string, unknown>,
    }
  }

  verifyAndParseWebhook(input: {
    readonly rawBody: string
    readonly headers: Headers
  }): GatewayWebhookParsedEvent {
    const header = input.headers.get("x-shipswift-payment-signature")
    if (!header || !this.webhookSecret) {
      throw new UnauthenticatedError(
        "Missing sandbox payment webhook signature.",
        "invalid_signature",
      )
    }
    const parts = header.split(",").map((p) => p.trim())
    const ts = parts.find((p) => p.startsWith("t="))?.slice(2)
    const sig = parts.find((p) => p.startsWith("v1="))?.slice(3)
    if (!ts || !sig) {
      throw new UnauthenticatedError("Malformed sandbox payment signature.", "invalid_signature")
    }
    const tsNum = Number(ts)
    if (!Number.isFinite(tsNum) || Math.abs(Math.floor(Date.now() / 1000) - tsNum) > 300) {
      throw new UnauthenticatedError("Expired sandbox webhook signature.", "invalid_signature")
    }
    const expected = createHmac("sha256", this.webhookSecret)
      .update(`${ts}.${input.rawBody}`)
      .digest("hex")
    const sigBuf = Buffer.from(sig, "utf8")
    const expBuf = Buffer.from(expected, "utf8")
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
      throw new UnauthenticatedError("Invalid sandbox payment signature.", "invalid_signature")
    }

    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(input.rawBody) as Record<string, unknown>
    } catch {
      throw new ValidationError("Invalid sandbox payment webhook JSON.")
    }
    const eventType = String(parsed.eventType ?? "")
    const externalEventId = String(
      parsed.externalEventId ??
        `sbx:${createHash("sha256").update(input.rawBody).digest("hex").slice(0, 24)}`,
    )

    if (eventType.startsWith("refund.")) {
      const statusRaw = String(parsed.status ?? "pending")
      return {
        provider: "sandbox",
        externalEventId,
        eventType,
        kind: "refund",
        paymentAttemptId:
          typeof parsed.paymentAttemptId === "string" ? parsed.paymentAttemptId : null,
        providerSessionId: null,
        providerPaymentId:
          typeof parsed.providerPaymentId === "string" ? parsed.providerPaymentId : null,
        refundRequestId: typeof parsed.refundRequestId === "string" ? parsed.refundRequestId : null,
        refundTransactionId:
          typeof parsed.refundTransactionId === "string" ? parsed.refundTransactionId : null,
        providerRefundId:
          typeof parsed.providerRefundId === "string" ? parsed.providerRefundId : null,
        refundStatus:
          statusRaw === "succeeded" ? "succeeded" : statusRaw === "failed" ? "failed" : "pending",
        amountMinor: typeof parsed.amountMinor === "number" ? parsed.amountMinor : null,
        currency: typeof parsed.currency === "string" ? parsed.currency.toUpperCase() : null,
        failureCode: typeof parsed.failureCode === "string" ? parsed.failureCode : null,
        failureMessage: typeof parsed.failureMessage === "string" ? parsed.failureMessage : null,
        occurredAt:
          typeof parsed.occurredAt === "string" ? new Date(parsed.occurredAt) : new Date(),
        rawPayload: parsed,
      }
    }

    return {
      provider: "sandbox",
      externalEventId,
      eventType,
      kind: "payment",
      paymentAttemptId:
        typeof parsed.paymentAttemptId === "string" ? parsed.paymentAttemptId : null,
      providerSessionId:
        typeof parsed.providerSessionId === "string" ? parsed.providerSessionId : null,
      providerPaymentId:
        typeof parsed.providerPaymentId === "string" ? parsed.providerPaymentId : null,
      refundRequestId: null,
      refundTransactionId: null,
      providerRefundId: null,
      paymentStatus: (parsed.status as PaymentAttemptStatus | undefined) ?? "pending",
      amountMinor: typeof parsed.amountMinor === "number" ? parsed.amountMinor : null,
      currency: typeof parsed.currency === "string" ? parsed.currency.toUpperCase() : null,
      failureCode: typeof parsed.failureCode === "string" ? parsed.failureCode : null,
      failureMessage: typeof parsed.failureMessage === "string" ? parsed.failureMessage : null,
      occurredAt: typeof parsed.occurredAt === "string" ? new Date(parsed.occurredAt) : new Date(),
      rawPayload: parsed,
    }
  }
}
