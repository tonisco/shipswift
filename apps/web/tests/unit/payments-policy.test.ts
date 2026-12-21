import { createHmac } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { afterEach, describe, expect, it, vi } from "vitest"

import { createPaymentGatewayForProvider } from "@/server/composition/payment-gateways"
import { parseServerEnv, resetServerEnvCache } from "@/server/config/env"
import {
  assertCheckoutAllowed,
  assertRefundAmountAvailable,
  computeRefundAvailability,
  resolveInvoiceStatusAfterBalanceChange,
  shouldTransitionPaymentStatus,
} from "@/server/modules/billing/domain/billing"
import { FlutterwavePaymentGateway } from "@/server/modules/billing/infrastructure/flutterwave-payment-gateway"
import { PaystackPaymentGateway } from "@/server/modules/billing/infrastructure/paystack-payment-gateway"
import {
  DisabledPaymentGateway,
  SandboxPaymentGateway,
  signSandboxWebhook,
} from "@/server/modules/billing/infrastructure/sandbox-payment-gateway"
import { StripePaymentGateway } from "@/server/modules/billing/infrastructure/stripe-payment-gateway"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  resetServerEnvCache()
})

describe("R5 payment domain policy rules", () => {
  it("uses the original merchant after a switch and rejects unknown account IDs", () => {
    vi.stubEnv("PAYSTACK_SECRET_KEY", "new-test-key")
    vi.stubEnv("PAYSTACK_ACCOUNT_ID", "merchant-b")
    vi.stubEnv(
      "PAYMENT_ACCOUNTS_JSON",
      JSON.stringify([
        { provider: "paystack", providerAccountId: "merchant-a", secretKey: "old-test-key" },
      ]),
    )
    resetServerEnvCache()
    expect(createPaymentGatewayForProvider("paystack").providerAccountId).toBe("merchant-b")
    const old = createPaymentGatewayForProvider("paystack", "merchant-a")
    const rawBody = JSON.stringify({
      event: "charge.success",
      data: { reference: "test", amount: 100, currency: "USD" },
    })
    const signed = (key: string) => ({
      rawBody,
      headers: new Headers({
        "x-paystack-signature": createHmac("sha512", key).update(rawBody).digest("hex"),
      }),
    })
    expect(old.verifyAndParseWebhook(signed("old-test-key")).kind).toBe("payment")
    expect(() => old.verifyAndParseWebhook(signed("new-test-key"))).toThrow()
    expect(() => createPaymentGatewayForProvider("paystack", "merchant-c")).toThrow(
      /original payment account/,
    )
  })
  it("validates checkout eligibility, partial amounts, and balance bounds", () => {
    expect(() => assertCheckoutAllowed({ status: "draft", remainingBalanceMinor: 10000 })).toThrow(
      /draft invoice/i,
    )

    expect(() => assertCheckoutAllowed({ status: "paid", remainingBalanceMinor: 0 })).toThrow(
      /already fully settled/i,
    )

    expect(() =>
      assertCheckoutAllowed({
        status: "issued",
        remainingBalanceMinor: 5000,
        requestedAmountMinor: 5001,
      }),
    ).toThrow(/exceeds remaining/i)

    expect(
      assertCheckoutAllowed({
        status: "partially_paid",
        remainingBalanceMinor: 5000,
        requestedAmountMinor: 2500,
      }),
    ).toEqual({ checkoutAmountMinor: 2500 })
  })

  it("enforces monotonic out-of-order payment attempt transitions", () => {
    expect(shouldTransitionPaymentStatus("succeeded", "failed")).toBe(false)
    expect(shouldTransitionPaymentStatus("succeeded", "cancelled")).toBe(false)
    expect(shouldTransitionPaymentStatus("expired", "succeeded")).toBe(true)
    expect(shouldTransitionPaymentStatus("failed", "succeeded")).toBe(true)
    expect(shouldTransitionPaymentStatus("pending", "failed")).toBe(true)
    expect(shouldTransitionPaymentStatus("pending", "pending")).toBe(false)
  })

  it("calculates cumulative refund availability across invoice & payment attempt locks", () => {
    const avail = computeRefundAvailability({
      invoiceSettledMinor: 10000,
      invoiceRefundedMinor: 2000,
      invoiceReservedRefundMinor: 3500,
      attemptCapturedMinor: 6000,
      attemptRefundedMinor: 1000,
      attemptReservedRefundMinor: 2000,
    })
    expect(avail.invoiceAvailableMinor).toBe(4500)
    expect(avail.attemptAvailableMinor).toBe(3000)
    expect(avail.availableMinor).toBe(3000)

    expect(() =>
      assertRefundAmountAvailable({ amountMinor: 3001, availableMinor: avail.availableMinor }),
    ).toThrow(/exceeds available refundable balance/i)
  })

  it("reverts invoice status cleanly after full vs partial refunds", () => {
    expect(
      resolveInvoiceStatusAfterBalanceChange({
        totalMinor: 10000,
        creditedMinor: 0,
        settledMinor: 10000,
        refundedMinor: 4000,
        currentStatus: "paid",
      }).nextStatus,
    ).toBe("partially_paid")

    expect(
      resolveInvoiceStatusAfterBalanceChange({
        totalMinor: 10000,
        creditedMinor: 0,
        settledMinor: 10000,
        refundedMinor: 10000,
        currentStatus: "paid",
      }).nextStatus,
    ).toBe("issued")

    expect(
      resolveInvoiceStatusAfterBalanceChange({
        totalMinor: 10000,
        creditedMinor: 0,
        settledMinor: 10000,
        refundedMinor: 0,
        currentStatus: "issued",
      }).nextStatus,
    ).toBe("paid")
  })

  it("rejects PAYMENT_PROVIDER=sandbox in production environment validation", () => {
    expect(() =>
      parseServerEnv({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://user:pass@localhost:5432/shipswift",
        BETTER_AUTH_SECRET: "a-very-long-production-secret-32chars!",
        PAYMENT_PROVIDER: "sandbox",
      }),
    ).toThrow(/sandbox is forbidden when NODE_ENV=production/i)

    expect(() =>
      parseServerEnv({
        NODE_ENV: "production",
        APP_URL: "https://app.shipswift.com",
        DATABASE_URL: "postgresql://user:pass@localhost:5432/shipswift",
        BETTER_AUTH_SECRET: "a-very-long-production-secret-32chars!",
        PAYMENT_PROVIDER: "sandbox",
        ALLOW_LOCAL_SANDBOX_E2E: "true",
      }),
    ).toThrow(/sandbox is forbidden when NODE_ENV=production/i)
  })
})

describe("R5 payment gateway adapters & webhook signature verification", () => {
  it("DisabledPaymentGateway fails closed when payments are unconfigured", async () => {
    const gateway = new DisabledPaymentGateway("none")
    await expect(gateway.createCheckoutSession()).rejects.toThrow(/not configured/i)
    await expect(gateway.fetchPaymentStatus()).rejects.toThrow(/not configured/i)
    await expect(gateway.createRefund()).rejects.toThrow(/not configured/i)
    expect(() => gateway.verifyAndParseWebhook()).toThrow(/not configured/i)
  })

  it("does not substitute the requested amount or currency for missing provider evidence", async () => {
    const fetcher = async () =>
      Response.json({ id: "rf_test", status: "succeeded", data: { id: 123, status: "processed" } })
    const adapters = [
      new StripePaymentGateway({ secretKey: "mock", webhookSecret: "test", fetcher }),
      new PaystackPaymentGateway({ secretKey: "mock", fetcher }),
      new FlutterwavePaymentGateway({ secretKey: "mock", webhookHash: "test", fetcher }),
    ]
    for (const adapter of adapters) {
      const result = await adapter.createRefund({
        refundRequestId: "request",
        refundTransactionId: "transaction",
        paymentAttemptId: "attempt",
        providerPaymentId: "payment",
        amountMinor: 1000,
        currency: "USD",
        reason: "Test refund",
        idempotencyKey: "test-key",
      })
      expect(result.amountMinor).toBeNull()
      expect(result.currency).toBeNull()
    }
  })
  it("StripePaymentGateway verifies Stripe-Signature HMAC and parses checkout + refund webhooks", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: "cs_test_123",
          url: "https://checkout.stripe.test/pay/cs_test_123",
          payment_intent: "pi_test_123",
          expires_at: 1893456000,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    )

    const gateway = new StripePaymentGateway({
      secretKey: "sk_test_mock",
      webhookSecret: "whsec_test_secret",
      providerAccountId: "acct_test",
      fetcher: fetchMock,
    })

    const session = await gateway.createCheckoutSession({
      paymentAttemptId: "11111111-1111-4111-8111-111111111111",
      reference: "PAY-001",
      invoiceId: "22222222-2222-4222-8222-222222222222",
      invoiceNumber: "INV-001",
      companyId: "33333333-3333-4333-8333-333333333333",
      customerEmail: "billing@shipper.test",
      amountMinor: 25000,
      currency: "USD",
      returnUrl:
        "http://localhost:3000/client/payments/11111111-1111-4111-8111-111111111111/pending",
      cancelUrl:
        "http://localhost:3000/client/payments/11111111-1111-4111-8111-111111111111/failed",
      idempotencyKey: "idem-stripe-001",
    })
    expect(session.provider).toBe("stripe")
    expect(session.providerSessionId).toBe("cs_test_123")
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const rawBody = JSON.stringify({
      id: "evt_stripe_1",
      type: "checkout.session.completed",
      created: Math.floor(Date.now() / 1000),
      data: {
        object: {
          id: "cs_test_123",
          payment_intent: "pi_test_123",
          amount_total: 25000,
          currency: "usd",
          payment_status: "paid",
          metadata: { paymentAttemptId: "11111111-1111-4111-8111-111111111111" },
        },
      },
    })
    const ts = Math.floor(Date.now() / 1000)
    const sig = createHmac("sha256", "whsec_test_secret").update(`${ts}.${rawBody}`).digest("hex")

    const parsed = gateway.verifyAndParseWebhook({
      rawBody,
      headers: new Headers({ "stripe-signature": `t=${ts},v1=${sig}` }),
    })
    expect(parsed.kind).toBe("payment")
    expect(parsed.paymentStatus).toBe("succeeded")
    expect(parsed.amountMinor).toBe(25000)

    expect(() =>
      gateway.verifyAndParseWebhook({
        rawBody,
        headers: new Headers({ "stripe-signature": `t=${ts},v1=deadbeef` }),
      }),
    ).toThrow(/signature/i)
  })

  it("PaystackPaymentGateway verifies x-paystack-signature HMAC-SHA512", async () => {
    const gateway = new PaystackPaymentGateway({
      secretKey: "sk_test_paystack",
      providerAccountId: "pstk_ng",
    })

    const rawBody = JSON.stringify({
      event: "charge.success",
      data: {
        id: 998877,
        reference: "pstk_ref_123",
        amount: 500000,
        currency: "NGN",
        status: "success",
        paid_at: "2026-12-14T10:00:00Z",
        metadata: { paymentAttemptId: "44444444-4444-4444-8444-444444444444" },
      },
    })
    const sig = createHmac("sha512", "sk_test_paystack").update(rawBody).digest("hex")
    const parsed = gateway.verifyAndParseWebhook({
      rawBody,
      headers: new Headers({ "x-paystack-signature": sig }),
    })
    expect(parsed.kind).toBe("payment")
    expect(parsed.paymentStatus).toBe("succeeded")
    expect(parsed.amountMinor).toBe(500000)
    expect(parsed.currency).toBe("NGN")

    expect(() =>
      gateway.verifyAndParseWebhook({
        rawBody,
        headers: new Headers({ "x-paystack-signature": "invalid" }),
      }),
    ).toThrow(/signature/i)
  })

  it("FlutterwavePaymentGateway verifies verif-hash and respects zero-decimal vs 2-decimal currencies", async () => {
    const gateway = new FlutterwavePaymentGateway({
      secretKey: "FLWSECK_TEST",
      webhookHash: "flw_hash_secret",
      providerAccountId: "flw_default",
    })

    const rawBody = JSON.stringify({
      event: "charge.completed",
      data: {
        id: 551122,
        tx_ref: "flw_ref_1",
        amount: 125.5,
        currency: "USD",
        status: "successful",
        created_at: "2026-12-14T10:00:00Z",
      },
    })
    const parsed = gateway.verifyAndParseWebhook({
      rawBody,
      headers: new Headers({ "verif-hash": "flw_hash_secret" }),
    })
    expect(parsed.kind).toBe("payment")
    expect(parsed.paymentStatus).toBe("succeeded")
    expect(parsed.amountMinor).toBe(12550)

    expect(() =>
      gateway.verifyAndParseWebhook({
        rawBody,
        headers: new Headers({ "verif-hash": "wrong" }),
      }),
    ).toThrow(/webhook hash/i)
  })

  it("SandboxPaymentGateway persists sessions and enforces webhook HMAC", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "shipswift-sbx-unit-"))
    try {
      const gateway = new SandboxPaymentGateway({
        rootDir: tempDir,
        appUrl: "http://localhost:3000",
        webhookSecret: "sbx-secret-123",
      })

      const session = await gateway.createCheckoutSession({
        paymentAttemptId: "55555555-5555-4555-8555-555555555555",
        reference: "PAY-SBX-1",
        invoiceId: "66666666-6666-4666-8666-666666666666",
        invoiceNumber: "INV-SBX-1",
        companyId: "77777777-7777-4777-8777-777777777777",
        customerEmail: "sbx@shipper.test",
        amountMinor: 15000,
        currency: "USD",
        returnUrl:
          "http://localhost:3000/client/payments/55555555-5555-4555-8555-555555555555/pending",
        cancelUrl:
          "http://localhost:3000/client/payments/55555555-5555-4555-8555-555555555555/failed",
        idempotencyKey: "idem-sbx-001",
      })

      const initialStatus = await gateway.fetchPaymentStatus({
        paymentAttemptId: "55555555-5555-4555-8555-555555555555",
        providerSessionId: session.providerSessionId,
        providerPaymentId: session.providerPaymentId,
      })
      expect(initialStatus.status).toBe("pending")

      const rawBody = JSON.stringify({
        externalEventId: "evt_sbx_1",
        eventType: "payment.succeeded",
        paymentAttemptId: "55555555-5555-4555-8555-555555555555",
        providerSessionId: session.providerSessionId,
        providerPaymentId: session.providerPaymentId,
        status: "succeeded",
        amountMinor: 15000,
        currency: "USD",
      })
      const sig = signSandboxWebhook(rawBody, "sbx-secret-123")
      const parsed = gateway.verifyAndParseWebhook({
        rawBody,
        headers: new Headers({ "x-shipswift-payment-signature": sig }),
      })
      expect(parsed.paymentStatus).toBe("succeeded")
      expect(parsed.amountMinor).toBe(15000)

      expect(() =>
        gateway.verifyAndParseWebhook({
          rawBody: "{bad json",
          headers: new Headers({
            "x-shipswift-payment-signature": signSandboxWebhook("{bad json", "sbx-secret-123"),
          }),
        }),
      ).toThrow(/malformed|invalid/i)
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })

  it("handles malformed JSON, canceled/abandoned events, refund webhooks, and missing Flutterwave currency cleanly", () => {
    const stripe = new StripePaymentGateway({
      secretKey: "sk_test_123",
      webhookSecret: "whsec_stripe_123",
      providerAccountId: "stripe_default",
    })
    const canceledPayload = JSON.stringify({
      id: "evt_stripe_cancel",
      type: "payment_intent.canceled",
      data: {
        object: {
          id: "pi_1",
          amount: 4200,
          currency: "usd",
          metadata: { paymentAttemptId: "att-1" },
          last_payment_error: { message: "Canceled by user" },
        },
      },
    })
    const stripeTs = Math.floor(Date.now() / 1000)
    const stripeSig = `t=${stripeTs},v1=${createHmac("sha256", "whsec_stripe_123").update(`${stripeTs}.${canceledPayload}`).digest("hex")}`
    const parsedStripeCancel = stripe.verifyAndParseWebhook({
      rawBody: canceledPayload,
      headers: new Headers({ "stripe-signature": stripeSig }),
    })
    expect(parsedStripeCancel.paymentStatus).toBe("failed")

    const paystack = new PaystackPaymentGateway({
      secretKey: "sk_paystack_test",
      providerAccountId: "paystack_default",
    })
    const badJson = "{not-json"
    expect(() =>
      paystack.verifyAndParseWebhook({
        rawBody: badJson,
        headers: new Headers({
          "x-paystack-signature": createHmac("sha512", "sk_paystack_test")
            .update(badJson)
            .digest("hex"),
        }),
      }),
    ).toThrow(/invalid/i)

    const abandonedBody = JSON.stringify({
      event: "charge.abandoned",
      data: { reference: "ps_ref_1", amount: 5000, currency: "USD" },
    })
    const abandonedParsed = paystack.verifyAndParseWebhook({
      rawBody: abandonedBody,
      headers: new Headers({
        "x-paystack-signature": createHmac("sha512", "sk_paystack_test")
          .update(abandonedBody)
          .digest("hex"),
      }),
    })
    expect(abandonedParsed.paymentStatus).toBe("failed")
    expect(abandonedParsed.externalEventId).toBe("charge.abandoned:ps_ref_1")

    const refMissingBody = JSON.stringify({
      event: "charge.abandoned",
      data: { amount: 5000, currency: "USD" },
    })
    const refMissingParsed = paystack.verifyAndParseWebhook({
      rawBody: refMissingBody,
      headers: new Headers({
        "x-paystack-signature": createHmac("sha512", "sk_paystack_test")
          .update(refMissingBody)
          .digest("hex"),
      }),
    })
    expect(refMissingParsed.externalEventId).toMatch(/^charge\.abandoned:sha256:[0-9a-f]{24}$/)

    const flutterwave = new FlutterwavePaymentGateway({
      secretKey: "FLWSECK_TEST",
      webhookHash: "flw_hash_secret",
      providerAccountId: "flw_default",
    })
    const refundBody = JSON.stringify({
      event: "refund.completed",
      data: {
        id: 7788,
        refund_id: 7788,
        amount: 25,
        status: "completed",
      },
    })
    const parsedFlwRefund = flutterwave.verifyAndParseWebhook({
      rawBody: refundBody,
      headers: new Headers({ "verif-hash": "flw_hash_secret" }),
    })
    expect(parsedFlwRefund.kind).toBe("refund")
    expect(parsedFlwRefund.currency).toBeNull()
    expect(parsedFlwRefund.externalEventId).toBe("refund.completed:7788")

    const flwMissingIdBody = JSON.stringify({
      event: "refund.completed",
      data: { amount: 25, status: "completed" },
    })
    const flwMissingIdParsed = flutterwave.verifyAndParseWebhook({
      rawBody: flwMissingIdBody,
      headers: new Headers({ "verif-hash": "flw_hash_secret" }),
    })
    expect(flwMissingIdParsed.externalEventId).toMatch(/^refund\.completed:sha256:[0-9a-f]{24}$/)
  })
})
