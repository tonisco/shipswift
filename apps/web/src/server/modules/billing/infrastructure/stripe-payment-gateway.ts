import { createHash, createHmac, timingSafeEqual } from "node:crypto"

import { ConflictError, UnauthenticatedError, ValidationError } from "../../identity/domain/errors"
import type {
  GatewayCheckoutSessionResult,
  GatewayPaymentStatusResult,
  GatewayRefundResult,
  GatewayWebhookParsedEvent,
  PaymentGateway,
} from "../application/ports"

const STRIPE_API_BASE = "https://api.stripe.com/v1"
const WEBHOOK_TOLERANCE_SECONDS = 300

function verifyStripeSignatureHeader(input: {
  readonly signatureHeader: string | null
  readonly rawBody: string
  readonly secret: string
}): void {
  if (!input.signatureHeader || !input.secret) {
    throw new UnauthenticatedError(
      "Missing Stripe webhook signature or secret.",
      "invalid_signature",
    )
  }

  const parts = input.signatureHeader.split(",").map((part) => part.trim())
  const timestamp = parts.find((p) => p.startsWith("t="))?.slice(2)
  const v1Signatures = parts.filter((p) => p.startsWith("v1=")).map((p) => p.slice(3))

  if (!timestamp || v1Signatures.length === 0) {
    throw new UnauthenticatedError("Malformed Stripe webhook signature.", "invalid_signature")
  }

  const parsedTs = Number(timestamp)
  const nowSec = Math.floor(Date.now() / 1000)
  if (!Number.isFinite(parsedTs) || Math.abs(nowSec - parsedTs) > WEBHOOK_TOLERANCE_SECONDS) {
    throw new UnauthenticatedError("Expired Stripe webhook timestamp.", "invalid_signature")
  }

  const signedPayload = `${timestamp}.${input.rawBody}`
  const expectedHex = createHmac("sha256", input.secret).update(signedPayload).digest("hex")
  const expectedBuf = Buffer.from(expectedHex, "utf8")

  const matched = v1Signatures.some((candidate) => {
    const candidateBuf = Buffer.from(candidate, "utf8")
    return candidateBuf.length === expectedBuf.length && timingSafeEqual(candidateBuf, expectedBuf)
  })
  if (!matched) {
    throw new UnauthenticatedError("Invalid Stripe webhook signature.", "invalid_signature")
  }
}

export class StripePaymentGateway implements PaymentGateway {
  readonly provider = "stripe" as const
  readonly providerAccountId: string
  private readonly secretKey: string
  private readonly webhookSecret: string
  private readonly fetcher: typeof fetch

  constructor(config: {
    readonly secretKey: string
    readonly webhookSecret: string
    readonly providerAccountId?: string
    readonly fetcher?: typeof fetch
  }) {
    this.secretKey = config.secretKey
    this.webhookSecret = config.webhookSecret
    const keyFingerprint = createHash("sha256").update(config.secretKey).digest("hex").slice(0, 10)
    this.providerAccountId = config.providerAccountId ?? `stripe:${keyFingerprint}`
    this.fetcher = config.fetcher ?? fetch
  }

  private async requestStripe<T>(
    path: string,
    init: {
      readonly method: "GET" | "POST"
      readonly formBody?: URLSearchParams
      readonly idempotencyKey?: string
    },
  ): Promise<T> {
    const response = await this.fetcher(`${STRIPE_API_BASE}${path}`, {
      method: init.method,
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        ...(init.formBody ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        ...(init.idempotencyKey ? { "Idempotency-Key": init.idempotencyKey } : {}),
      },
      body: init.formBody?.toString(),
    })

    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>
    if (!response.ok) {
      const errObj = data.error as { message?: string } | undefined
      throw new ConflictError(
        errObj?.message ?? `Stripe API error (${response.status}).`,
        "payment_provider_error",
      )
    }
    return data as T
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
    const form = new URLSearchParams()
    form.set("mode", "payment")
    form.set("success_url", input.returnUrl)
    form.set("cancel_url", input.cancelUrl)
    form.set("client_reference_id", input.paymentAttemptId)
    form.set("line_items[0][quantity]", "1")
    form.set("line_items[0][price_data][currency]", input.currency.toLowerCase())
    form.set("line_items[0][price_data][unit_amount]", String(input.amountMinor))
    form.set(
      "line_items[0][price_data][product_data][name]",
      `ShipSwift Invoice ${input.invoiceNumber}`,
    )
    form.set("metadata[paymentAttemptId]", input.paymentAttemptId)
    form.set("metadata[invoiceId]", input.invoiceId)
    form.set("metadata[companyId]", input.companyId)
    form.set("payment_intent_data[metadata][paymentAttemptId]", input.paymentAttemptId)
    form.set("payment_intent_data[metadata][invoiceId]", input.invoiceId)
    if (input.customerEmail) {
      form.set("customer_email", input.customerEmail)
    }

    const session = await this.requestStripe<{
      id: string
      url?: string
      payment_intent?: string | null
      expires_at?: number
    }>("/checkout/sessions", {
      method: "POST",
      formBody: form,
      idempotencyKey: input.idempotencyKey,
    })

    if (!session.url) {
      throw new ConflictError(
        "Stripe did not return a hosted checkout URL.",
        "payment_provider_error",
      )
    }

    return {
      provider: "stripe",
      providerAccountId: this.providerAccountId,
      providerSessionId: session.id,
      providerPaymentId: typeof session.payment_intent === "string" ? session.payment_intent : null,
      checkoutUrl: session.url,
      expiresAt:
        typeof session.expires_at === "number" ? new Date(session.expires_at * 1000) : null,
    }
  }

  async fetchPaymentStatus(input: {
    readonly paymentAttemptId: string
    readonly providerSessionId: string
    readonly providerPaymentId: string | null
  }): Promise<GatewayPaymentStatusResult> {
    const session = await this.requestStripe<Record<string, unknown>>(
      `/checkout/sessions/${encodeURIComponent(input.providerSessionId)}`,
      { method: "GET" },
    )
    const paymentStatus = String(session.payment_status ?? "")
    const sessionStatus = String(session.status ?? "")
    const paymentIntent =
      typeof session.payment_intent === "string" ? session.payment_intent : input.providerPaymentId
    const amountTotal = typeof session.amount_total === "number" ? session.amount_total : null
    const currency = typeof session.currency === "string" ? session.currency.toUpperCase() : null

    const mappedStatus =
      paymentStatus === "paid"
        ? "succeeded"
        : sessionStatus === "expired"
          ? "expired"
          : sessionStatus === "canceled" || sessionStatus === "cancelled"
            ? "failed"
            : "pending"

    return {
      status: mappedStatus,
      providerPaymentId: paymentIntent,
      amountMinor: amountTotal,
      currency,
      failureCode: mappedStatus === "failed" ? "checkout_canceled" : null,
      failureMessage:
        mappedStatus === "expired"
          ? "Checkout session expired."
          : mappedStatus === "failed"
            ? "Checkout session canceled."
            : null,
      settledAt: mappedStatus === "succeeded" ? new Date() : null,
      rawPayload: session,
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
    const form = new URLSearchParams()
    form.set("payment_intent", input.providerPaymentId)
    form.set("amount", String(input.amountMinor))
    form.set("metadata[refundRequestId]", input.refundRequestId)
    form.set("metadata[refundTransactionId]", input.refundTransactionId)
    form.set("metadata[paymentAttemptId]", input.paymentAttemptId)

    const refund = await this.requestStripe<{
      id: string
      status?: string
      amount?: number
      currency?: string
      failure_reason?: string
      created?: number
    }>("/refunds", {
      method: "POST",
      formBody: form,
      idempotencyKey: input.idempotencyKey,
    })

    const mappedStatus =
      refund.status === "succeeded"
        ? "succeeded"
        : refund.status === "failed" || refund.status === "canceled"
          ? "failed"
          : "pending"

    return {
      providerRefundId: refund.id,
      status: mappedStatus,
      amountMinor: typeof refund.amount === "number" ? refund.amount : null,
      currency: typeof refund.currency === "string" ? refund.currency.toUpperCase() : null,
      failureCode: mappedStatus === "failed" ? (refund.failure_reason ?? "refund_failed") : null,
      failureMessage:
        mappedStatus === "failed" ? (refund.failure_reason ?? "Refund failed.") : null,
      settledAt:
        mappedStatus === "succeeded" && typeof refund.created === "number"
          ? new Date(refund.created * 1000)
          : null,
      rawPayload: refund as unknown as Record<string, unknown>,
    }
  }

  async fetchRefundStatus(input: {
    readonly refundTransactionId: string
    readonly providerRefundId: string
  }): Promise<GatewayRefundResult> {
    const refund = await this.requestStripe<Record<string, unknown>>(
      `/refunds/${encodeURIComponent(input.providerRefundId)}`,
      { method: "GET" },
    )
    const statusRaw = String(refund.status ?? "pending")
    const status =
      statusRaw === "succeeded"
        ? "succeeded"
        : statusRaw === "failed" || statusRaw === "canceled"
          ? "failed"
          : "pending"

    return {
      providerRefundId: String(refund.id ?? ""),
      linkedRefundTransactionId: (refund.metadata as { refundTransactionId?: string } | undefined)
        ?.refundTransactionId,
      status,
      amountMinor: typeof refund.amount === "number" ? refund.amount : null,
      currency: typeof refund.currency === "string" ? refund.currency.toUpperCase() : null,
      failureCode: typeof refund.failure_reason === "string" ? refund.failure_reason : null,
      failureMessage: typeof refund.failure_reason === "string" ? refund.failure_reason : null,
      settledAt: status === "succeeded" ? new Date() : null,
      rawPayload: refund,
    }
  }

  verifyAndParseWebhook(input: {
    readonly rawBody: string
    readonly headers: Headers
  }): GatewayWebhookParsedEvent {
    verifyStripeSignatureHeader({
      signatureHeader: input.headers.get("stripe-signature"),
      rawBody: input.rawBody,
      secret: this.webhookSecret,
    })

    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(input.rawBody) as Record<string, unknown>
    } catch {
      throw new ValidationError("Invalid Stripe webhook JSON.")
    }

    const eventType = String(parsed.type ?? "")
    const externalEventId = String(parsed.id ?? "")
    const createdSec =
      typeof parsed.created === "number" ? parsed.created : Math.floor(Date.now() / 1000)
    const dataObj = ((parsed.data as Record<string, unknown> | undefined)?.object ?? {}) as Record<
      string,
      unknown
    >
    const metadata = (dataObj.metadata as Record<string, unknown> | undefined) ?? {}

    if (
      eventType === "checkout.session.completed" ||
      eventType === "checkout.session.async_payment_succeeded" ||
      eventType === "checkout.session.async_payment_failed" ||
      eventType === "checkout.session.expired"
    ) {
      const paymentStatusField = String(dataObj.payment_status ?? "")
      const targetStatus =
        eventType === "checkout.session.async_payment_failed"
          ? "failed"
          : eventType === "checkout.session.expired"
            ? "expired"
            : paymentStatusField === "paid"
              ? "succeeded"
              : "processing"

      return {
        provider: "stripe",
        externalEventId,
        eventType,
        kind: "payment",
        paymentAttemptId:
          typeof metadata.paymentAttemptId === "string"
            ? metadata.paymentAttemptId
            : typeof dataObj.client_reference_id === "string"
              ? dataObj.client_reference_id
              : null,
        providerSessionId: typeof dataObj.id === "string" ? dataObj.id : null,
        providerPaymentId:
          typeof dataObj.payment_intent === "string" ? dataObj.payment_intent : null,
        refundRequestId: null,
        refundTransactionId: null,
        providerRefundId: null,
        paymentStatus: targetStatus,
        amountMinor: typeof dataObj.amount_total === "number" ? dataObj.amount_total : null,
        currency: typeof dataObj.currency === "string" ? dataObj.currency.toUpperCase() : null,
        failureCode: targetStatus === "failed" ? "async_payment_failed" : null,
        failureMessage: targetStatus === "failed" ? "Async payment failed at Stripe." : null,
        occurredAt: new Date(createdSec * 1000),
        rawPayload: parsed,
      }
    }

    if (
      eventType === "payment_intent.succeeded" ||
      eventType === "payment_intent.payment_failed" ||
      eventType === "payment_intent.canceled"
    ) {
      const errObj = dataObj.last_payment_error as { code?: string; message?: string } | undefined
      return {
        provider: "stripe",
        externalEventId,
        eventType,
        kind: "payment",
        paymentAttemptId:
          typeof metadata.paymentAttemptId === "string" ? metadata.paymentAttemptId : null,
        providerSessionId: null,
        providerPaymentId: typeof dataObj.id === "string" ? dataObj.id : null,
        refundRequestId: null,
        refundTransactionId: null,
        providerRefundId: null,
        paymentStatus: eventType === "payment_intent.succeeded" ? "succeeded" : "failed",
        amountMinor:
          typeof dataObj.amount_received === "number"
            ? dataObj.amount_received
            : typeof dataObj.amount === "number"
              ? dataObj.amount
              : null,
        currency: typeof dataObj.currency === "string" ? dataObj.currency.toUpperCase() : null,
        failureCode: errObj?.code ?? null,
        failureMessage: errObj?.message ?? null,
        occurredAt: new Date(createdSec * 1000),
        rawPayload: parsed,
      }
    }

    if (
      eventType === "refund.created" ||
      eventType === "refund.updated" ||
      eventType === "refund.failed"
    ) {
      const statusRaw = String(
        dataObj.status ?? (eventType === "refund.failed" ? "failed" : "pending"),
      )
      const refundStatus =
        eventType === "refund.failed" || statusRaw === "failed" || statusRaw === "canceled"
          ? "failed"
          : statusRaw === "succeeded"
            ? "succeeded"
            : "pending"
      return {
        provider: "stripe",
        externalEventId,
        eventType,
        kind: "refund",
        paymentAttemptId:
          typeof metadata.paymentAttemptId === "string" ? metadata.paymentAttemptId : null,
        providerSessionId: null,
        providerPaymentId:
          typeof dataObj.payment_intent === "string" ? dataObj.payment_intent : null,
        refundRequestId:
          typeof metadata.refundRequestId === "string" ? metadata.refundRequestId : null,
        refundTransactionId:
          typeof metadata.refundTransactionId === "string" ? metadata.refundTransactionId : null,
        providerRefundId: typeof dataObj.id === "string" ? dataObj.id : null,
        refundStatus,
        amountMinor: typeof dataObj.amount === "number" ? dataObj.amount : null,
        currency: typeof dataObj.currency === "string" ? dataObj.currency.toUpperCase() : null,
        failureCode: typeof dataObj.failure_reason === "string" ? dataObj.failure_reason : null,
        failureMessage: typeof dataObj.failure_reason === "string" ? dataObj.failure_reason : null,
        occurredAt: new Date(createdSec * 1000),
        rawPayload: parsed,
      }
    }

    return {
      provider: "stripe",
      externalEventId,
      eventType,
      kind: "ignored",
      paymentAttemptId: null,
      providerSessionId: null,
      providerPaymentId: null,
      refundRequestId: null,
      refundTransactionId: null,
      providerRefundId: null,
      amountMinor: null,
      currency: null,
      failureCode: null,
      failureMessage: null,
      occurredAt: new Date(createdSec * 1000),
      rawPayload: parsed,
    }
  }
}
