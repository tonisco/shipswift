import { createHash, timingSafeEqual } from "node:crypto"

import { getCurrencyMinorDigits, minorToMajorInput } from "../../../../contracts/money"
import { ConflictError, UnauthenticatedError } from "../../identity/domain/errors"
import type {
  GatewayCheckoutSessionResult,
  GatewayPaymentStatusResult,
  GatewayRefundResult,
  GatewayWebhookParsedEvent,
  PaymentGateway,
} from "../application/ports"

const FLUTTERWAVE_API_BASE = "https://api.flutterwave.com/v3"

function majorToMinor(major: unknown, currency: string): number | null {
  const num = typeof major === "number" ? major : typeof major === "string" ? Number(major) : NaN
  if (!Number.isFinite(num)) return null
  const digits = getCurrencyMinorDigits(currency)
  return Math.round(num * 10 ** digits)
}

export class FlutterwavePaymentGateway implements PaymentGateway {
  readonly provider = "flutterwave" as const
  readonly providerAccountId: string
  private readonly secretKey: string
  private readonly webhookHash: string
  private readonly fetcher: typeof fetch

  constructor(config: {
    readonly secretKey: string
    readonly webhookHash: string
    readonly providerAccountId?: string
    readonly fetcher?: typeof fetch
  }) {
    this.secretKey = config.secretKey
    this.webhookHash = config.webhookHash
    const fingerprint = createHash("sha256").update(config.secretKey).digest("hex").slice(0, 10)
    this.providerAccountId = config.providerAccountId ?? `flw:${fingerprint}`
    this.fetcher = config.fetcher ?? fetch
  }

  private async requestFlutterwave<T>(
    path: string,
    init: { readonly method: "GET" | "POST"; readonly body?: unknown },
  ): Promise<T> {
    const res = await this.fetcher(`${FLUTTERWAVE_API_BASE}${path}`, {
      method: init.method,
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    })

    const json = (await res.json().catch(() => ({}))) as {
      status?: string
      message?: string
      data?: T
    }
    if (!res.ok || json.status === "error" || json.data === undefined) {
      throw new ConflictError(
        json.message ?? `Flutterwave API error (${res.status}).`,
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
    const txRef = `${input.reference}-${input.paymentAttemptId.slice(0, 8)}`
    const majorAmount = Number(minorToMajorInput(input.currency, input.amountMinor))
    const data = await this.requestFlutterwave<{ link: string }>("/payments", {
      method: "POST",
      body: {
        tx_ref: txRef,
        amount: majorAmount,
        currency: input.currency.toUpperCase(),
        redirect_url: input.returnUrl,
        customer: {
          email: input.customerEmail ?? "billing@shipswift.example",
        },
        meta: {
          paymentAttemptId: input.paymentAttemptId,
          invoiceId: input.invoiceId,
          companyId: input.companyId,
        },
      },
    })

    return {
      provider: "flutterwave",
      providerAccountId: this.providerAccountId,
      providerSessionId: txRef,
      providerPaymentId: null,
      checkoutUrl: data.link,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    }
  }

  async fetchPaymentStatus(input: {
    readonly paymentAttemptId: string
    readonly providerSessionId: string
    readonly providerPaymentId: string | null
  }): Promise<GatewayPaymentStatusResult> {
    const query = input.providerPaymentId
      ? `/transactions/${encodeURIComponent(input.providerPaymentId)}/verify`
      : `/transactions/verify_by_reference?tx_ref=${encodeURIComponent(input.providerSessionId)}`
    const data = await this.requestFlutterwave<Record<string, unknown>>(query, { method: "GET" })
    const rawStatus = String(data.status ?? "pending").toLowerCase()
    const currency = typeof data.currency === "string" ? data.currency.toUpperCase() : "USD"

    return {
      status:
        rawStatus === "successful" ? "succeeded" : rawStatus === "failed" ? "failed" : "pending",
      providerPaymentId: data.id !== undefined ? String(data.id) : input.providerPaymentId,
      amountMinor: majorToMinor(data.amount, currency),
      currency,
      failureCode: rawStatus === "failed" ? "flutterwave_failed" : null,
      failureMessage:
        typeof data.processor_response === "string" && rawStatus === "failed"
          ? data.processor_response
          : null,
      settledAt: rawStatus === "successful" ? new Date() : null,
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
    const majorAmount = Number(minorToMajorInput(input.currency, input.amountMinor))
    const data = await this.requestFlutterwave<Record<string, unknown>>(
      `/transactions/${encodeURIComponent(input.providerPaymentId)}/refund`,
      {
        method: "POST",
        body: {
          amount: majorAmount,
          comments: ("ShipSwift/" + input.refundTransactionId + " " + input.reason).slice(0, 240),
        },
      },
    )
    const statusRaw = String(data.status ?? "pending").toLowerCase()
    const status =
      statusRaw === "completed" || statusRaw === "succeeded"
        ? "succeeded"
        : statusRaw === "failed"
          ? "failed"
          : "pending"

    if (data.id == null) throw new Error("Provider did not return a refund reference.")
    return {
      providerRefundId: String(data.id),
      status,
      amountMinor:
        typeof data.currency === "string"
          ? majorToMinor(data.amount_refunded ?? data.amount, data.currency.toUpperCase())
          : null,
      currency: typeof data.currency === "string" ? data.currency.toUpperCase() : null,
      failureCode: status === "failed" ? "flutterwave_refund_failed" : null,
      failureMessage: status === "failed" ? "Flutterwave refund failed." : null,
      settledAt: status === "succeeded" ? new Date() : null,
      rawPayload: data,
    }
  }

  async fetchRefundStatus(input: {
    readonly refundTransactionId: string
    readonly providerRefundId: string
  }): Promise<GatewayRefundResult> {
    const data = await this.requestFlutterwave<Record<string, unknown>>(
      `/refunds/${encodeURIComponent(input.providerRefundId)}`,
      { method: "GET" },
    )
    const statusRaw = String(data.status ?? "pending").toLowerCase()
    const status =
      statusRaw === "completed" || statusRaw === "succeeded"
        ? "succeeded"
        : statusRaw === "failed"
          ? "failed"
          : "pending"
    const currency = typeof data.currency === "string" ? data.currency.toUpperCase() : null
    return {
      providerRefundId: String(data.id ?? ""),
      linkedRefundTransactionId: /^ShipSwift\/([0-9a-f-]{36})(?: |$)/i.exec(
        String(data.comments ?? data.comment ?? ""),
      )?.[1],
      status,
      amountMinor: currency ? majorToMinor(data.amount_refunded ?? data.amount, currency) : null,
      currency,
      failureCode: status === "failed" ? "flutterwave_refund_failed" : null,
      failureMessage: status === "failed" ? "Flutterwave refund failed." : null,
      settledAt: status === "succeeded" ? new Date() : null,
      rawPayload: data,
    }
  }

  verifyAndParseWebhook(input: {
    readonly rawBody: string
    readonly headers: Headers
  }): GatewayWebhookParsedEvent {
    const sig = input.headers.get("verif-hash")
    if (!sig || !this.webhookHash) {
      throw new UnauthenticatedError("Missing Flutterwave webhook hash.", "invalid_signature")
    }
    const sigBuf = Buffer.from(sig, "utf8")
    const expectedBuf = Buffer.from(this.webhookHash, "utf8")
    if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
      throw new UnauthenticatedError("Invalid Flutterwave webhook hash.", "invalid_signature")
    }

    const parsed = JSON.parse(input.rawBody) as Record<string, unknown>
    const eventType = String(parsed.event ?? "")
    const data = (parsed.data as Record<string, unknown> | undefined) ?? {}
    const meta = (parsed.meta_data as Record<string, unknown> | undefined) ?? {}
    const currency = typeof data.currency === "string" ? data.currency.toUpperCase() : "USD"
    const externalEventId = String(parsed.id ?? `${eventType}:${String(data.id ?? Date.now())}`)

    if (eventType === "charge.completed") {
      const statusRaw = String(data.status ?? "pending").toLowerCase()
      return {
        provider: "flutterwave",
        externalEventId,
        eventType,
        kind: "payment",
        paymentAttemptId: typeof meta.paymentAttemptId === "string" ? meta.paymentAttemptId : null,
        providerSessionId: typeof data.tx_ref === "string" ? data.tx_ref : null,
        providerPaymentId: data.id !== undefined ? String(data.id) : null,
        refundRequestId: null,
        refundTransactionId: null,
        providerRefundId: null,
        paymentStatus:
          statusRaw === "successful" ? "succeeded" : statusRaw === "failed" ? "failed" : "pending",
        amountMinor: majorToMinor(data.amount, currency),
        currency,
        failureCode: statusRaw === "failed" ? "flutterwave_failed" : null,
        failureMessage:
          typeof data.processor_response === "string" && statusRaw === "failed"
            ? data.processor_response
            : null,
        occurredAt: new Date(),
        rawPayload: parsed,
      }
    }

    return {
      provider: "flutterwave",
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
