import { createHash, createHmac, timingSafeEqual } from "node:crypto"

import { ConflictError, UnauthenticatedError, ValidationError } from "../../identity/domain/errors"
import type {
  GatewayCheckoutSessionResult,
  GatewayPaymentStatusResult,
  GatewayRefundResult,
  GatewayWebhookParsedEvent,
  PaymentGateway,
} from "../application/ports"

const PAYSTACK_API_BASE = "https://api.paystack.co"

export class PaystackPaymentGateway implements PaymentGateway {
  readonly provider = "paystack" as const
  readonly providerAccountId: string
  private readonly secretKey: string
  private readonly fetcher: typeof fetch

  constructor(config: {
    readonly secretKey: string
    readonly providerAccountId?: string
    readonly fetcher?: typeof fetch
  }) {
    this.secretKey = config.secretKey
    const fingerprint = createHash("sha256").update(config.secretKey).digest("hex").slice(0, 10)
    this.providerAccountId = config.providerAccountId ?? `paystack:${fingerprint}`
    this.fetcher = config.fetcher ?? fetch
  }

  private async requestPaystack<T>(
    path: string,
    init: { readonly method: "GET" | "POST"; readonly body?: unknown },
  ): Promise<T> {
    const res = await this.fetcher(`${PAYSTACK_API_BASE}${path}`, {
      method: init.method,
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    })

    const json = (await res.json().catch(() => ({}))) as {
      status?: boolean
      message?: string
      data?: T
    }
    if (!res.ok || json.status === false || json.data === undefined) {
      throw new ConflictError(
        json.message ?? `Paystack API error (${res.status}).`,
        "payment_provider_error",
      )
    }
    return json.data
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
    const data = await this.requestPaystack<{
      authorization_url: string
      reference: string
    }>("/transaction/initialize", {
      method: "POST",
      body: {
        email: input.customerEmail ?? "billing@shipswift.example",
        amount: input.amountMinor,
        currency: input.currency.toUpperCase(),
        reference: `${input.reference}-${input.paymentAttemptId.slice(0, 8)}`,
        callback_url: input.returnUrl,
        metadata: {
          paymentAttemptId: input.paymentAttemptId,
          invoiceId: input.invoiceId,
          companyId: input.companyId,
          cancel_action: input.cancelUrl,
        },
      },
    })

    return {
      provider: "paystack",
      providerAccountId: this.providerAccountId,
      providerSessionId: data.reference,
      providerPaymentId: data.reference,
      checkoutUrl: data.authorization_url,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    }
  }

  async fetchPaymentStatus(input: {
    readonly paymentAttemptId: string
    readonly providerSessionId: string
    readonly providerPaymentId: string | null
  }): Promise<GatewayPaymentStatusResult> {
    const ref = input.providerPaymentId ?? input.providerSessionId
    const data = await this.requestPaystack<Record<string, unknown>>(
      `/transaction/verify/${encodeURIComponent(ref)}`,
      { method: "GET" },
    )
    const rawStatus = String(data.status ?? "pending").toLowerCase()
    const mapped =
      rawStatus === "success"
        ? "succeeded"
        : rawStatus === "failed" || rawStatus === "abandoned"
          ? "failed"
          : "pending"

    return {
      status: mapped,
      providerPaymentId: typeof data.reference === "string" ? data.reference : ref,
      amountMinor: typeof data.amount === "number" ? data.amount : null,
      currency: typeof data.currency === "string" ? data.currency.toUpperCase() : null,
      failureCode: mapped === "failed" ? "paystack_failed" : null,
      failureMessage:
        typeof data.gateway_response === "string" && mapped === "failed"
          ? data.gateway_response
          : null,
      settledAt: typeof data.paid_at === "string" ? new Date(data.paid_at) : null,
      rawPayload: data,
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
    const data = await this.requestPaystack<Record<string, unknown>>("/refund", {
      method: "POST",
      body: {
        transaction: input.providerPaymentId,
        amount: input.amountMinor,
        currency: input.currency.toUpperCase(),
        merchant_note: ("ShipSwift/" + input.refundTransactionId + " " + input.reason).slice(
          0,
          240,
        ),
      },
    })
    const statusRaw = String(data.status ?? "pending")
    const status =
      statusRaw === "processed" ? "succeeded" : statusRaw === "failed" ? "failed" : "pending"

    if (data.id == null) throw new Error("Provider did not return a refund reference.")
    return {
      providerRefundId: String(data.id),
      status,
      amountMinor: typeof data.amount === "number" ? data.amount : null,
      currency: typeof data.currency === "string" ? data.currency.toUpperCase() : null,
      failureCode: status === "failed" ? "paystack_refund_failed" : null,
      failureMessage: status === "failed" ? "Paystack refund failed." : null,
      settledAt: status === "succeeded" ? new Date() : null,
      rawPayload: data,
    }
  }

  async fetchRefundStatus(input: {
    readonly refundTransactionId: string
    readonly providerRefundId: string
  }): Promise<GatewayRefundResult> {
    const data = await this.requestPaystack<Record<string, unknown>>(
      `/refund/${encodeURIComponent(input.providerRefundId)}`,
      { method: "GET" },
    )
    const statusRaw = String(data.status ?? "pending")
    const status =
      statusRaw === "processed" ? "succeeded" : statusRaw === "failed" ? "failed" : "pending"

    return {
      providerRefundId: String(data.id ?? ""),
      linkedRefundTransactionId: /^ShipSwift\/([0-9a-f-]{36})(?: |$)/i.exec(
        String(data.merchant_note ?? ""),
      )?.[1],
      status,
      amountMinor: typeof data.amount === "number" ? data.amount : null,
      currency: typeof data.currency === "string" ? data.currency.toUpperCase() : null,
      failureCode: status === "failed" ? "paystack_refund_failed" : null,
      failureMessage: status === "failed" ? "Paystack refund failed." : null,
      settledAt: status === "succeeded" ? new Date() : null,
      rawPayload: data,
    }
  }

  verifyAndParseWebhook(input: {
    readonly rawBody: string
    readonly headers: Headers
  }): GatewayWebhookParsedEvent {
    const sig = input.headers.get("x-paystack-signature")
    if (!sig || !this.secretKey) {
      throw new UnauthenticatedError("Missing Paystack webhook signature.", "invalid_signature")
    }
    const expected = createHmac("sha512", this.secretKey).update(input.rawBody).digest("hex")
    const sigBuf = Buffer.from(sig, "utf8")
    const expectedBuf = Buffer.from(expected, "utf8")
    if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
      throw new UnauthenticatedError("Invalid Paystack webhook signature.", "invalid_signature")
    }

    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(input.rawBody) as Record<string, unknown>
    } catch {
      throw new ValidationError("Invalid Paystack webhook JSON.")
    }
    const eventType = String(parsed.event ?? "")
    const data = (parsed.data as Record<string, unknown> | undefined) ?? {}
    const metadata = (data.metadata as Record<string, unknown> | undefined) ?? {}
    const payloadHash = createHash("sha256").update(input.rawBody).digest("hex").slice(0, 24)
    const fallbackId = data.id ?? data.reference ?? `sha256:${payloadHash}`
    const externalEventId = String(parsed.id ?? `${eventType}:${String(fallbackId)}`)

    if (
      eventType === "charge.success" ||
      eventType === "charge.failed" ||
      eventType === "charge.abandoned"
    ) {
      const dataStatus = String(data.status ?? "").toLowerCase()
      const paymentStatus =
        eventType === "charge.success" && dataStatus !== "abandoned" && dataStatus !== "failed"
          ? "succeeded"
          : "failed"
      return {
        provider: "paystack",
        externalEventId,
        eventType,
        kind: "payment",
        paymentAttemptId:
          typeof metadata.paymentAttemptId === "string" ? metadata.paymentAttemptId : null,
        providerSessionId: typeof data.reference === "string" ? data.reference : null,
        providerPaymentId: typeof data.reference === "string" ? data.reference : null,
        refundRequestId: null,
        refundTransactionId: null,
        providerRefundId: null,
        paymentStatus,
        amountMinor: typeof data.amount === "number" ? data.amount : null,
        currency: typeof data.currency === "string" ? data.currency.toUpperCase() : null,
        failureCode: paymentStatus === "failed" ? "charge_failed" : null,
        failureMessage:
          typeof data.gateway_response === "string" && paymentStatus === "failed"
            ? data.gateway_response
            : paymentStatus === "failed"
              ? "Paystack payment failed or was abandoned."
              : null,
        occurredAt: typeof data.paid_at === "string" ? new Date(data.paid_at) : new Date(),
        rawPayload: parsed,
      }
    }

    if (eventType === "refund.processed" || eventType === "refund.failed") {
      return {
        provider: "paystack",
        externalEventId,
        eventType,
        kind: "refund",
        paymentAttemptId: null,
        providerSessionId: null,
        providerPaymentId:
          typeof data.transaction_reference === "string" ? data.transaction_reference : null,
        refundRequestId: null,
        refundTransactionId:
          /^ShipSwift\/([0-9a-f-]{36})(?: |$)/i.exec(String(data.merchant_note ?? ""))?.[1] ?? null,
        providerRefundId: data.id !== undefined ? String(data.id) : null,
        refundStatus: eventType === "refund.processed" ? "succeeded" : "failed",
        amountMinor: typeof data.amount === "number" ? data.amount : null,
        currency: typeof data.currency === "string" ? data.currency.toUpperCase() : null,
        failureCode: eventType === "refund.failed" ? "refund_failed" : null,
        failureMessage: eventType === "refund.failed" ? "Paystack refund failed." : null,
        occurredAt: new Date(),
        rawPayload: parsed,
      }
    }

    return {
      provider: "paystack",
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
      occurredAt: new Date(),
      rawPayload: parsed,
    }
  }
}
