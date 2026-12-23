import { randomUUID } from "node:crypto"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { afterAll, describe, expect, it, vi } from "vitest"

import { GET as dashboardRoute } from "@/app/api/v1/dashboard/route"
import { POST as checkoutInvoiceRoute } from "@/app/api/v1/invoices/[invoiceId]/checkout/route"
import { POST as issueInvoiceRoute } from "@/app/api/v1/invoices/[invoiceId]/issue/route"
import { GET as getInvoiceRoute } from "@/app/api/v1/invoices/[invoiceId]/route"
import { POST as recordSettlementRoute } from "@/app/api/v1/invoices/[invoiceId]/settlements/route"
import { POST as createInvoiceRoute } from "@/app/api/v1/invoices/route"
import { POST as reconcilePaymentRoute } from "@/app/api/v1/payments/[paymentId]/reconcile/route"
import { GET as getPaymentRoute } from "@/app/api/v1/payments/[paymentId]/route"
import { POST as sandboxCheckoutRoute } from "@/app/api/v1/payments/sandbox-checkout/route"
import { POST as decideRefundRoute } from "@/app/api/v1/refunds/[refundId]/decision/route"
import { GET as getRefundRoute } from "@/app/api/v1/refunds/[refundId]/route"
import { GET as listRefundsRoute, POST as createRefundRoute } from "@/app/api/v1/refunds/route"
import { POST as paymentWebhookRoute } from "@/app/api/v1/webhooks/payments/[provider]/route"
import { getAuth } from "@/server/auth/config"
import { createWorkerRuntime } from "@/server/composition/worker"
import { getServerEnv, resetServerEnvCache } from "@/server/config/env"
import { closePgPool, getPgPool } from "@/server/infrastructure/db"
import { disconnectPrismaClient, getPrismaClient } from "@/server/infrastructure/prisma"
import {
  SandboxPaymentGateway,
  signSandboxWebhook,
} from "@/server/modules/billing/infrastructure/sandbox-payment-gateway"
import { createCompanyOnboarding } from "@/server/modules/identity/application/use-cases"
import { PrismaIdentityRepository } from "@/server/modules/identity/infrastructure/prisma-identity-repository"

function extractCookieHeader(headers: Headers): string {
  const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie
  if (typeof getSetCookie === "function") {
    return getSetCookie
      .call(headers)
      .map((entry) => entry.split(";")[0]?.trim())
      .filter(
        (entry): entry is string =>
          typeof entry === "string" && entry.length > 0 && !entry.endsWith("="),
      )
      .join("; ")
  }
  return (headers.get("set-cookie") ?? "").split(";")[0] ?? ""
}

const DEFAULT_ORIGIN = getServerEnv().APP_URL

function apiRequest(
  urlPath: string,
  init: {
    method?: string
    cookie?: string
    body?: unknown
    rawBody?: string
    headers?: Record<string, string>
  } = {},
): Request {
  const method = init.method ?? "GET"
  const headers = new Headers(init.headers ?? {})
  if (init.cookie) headers.set("cookie", init.cookie)
  if (method !== "GET" && method !== "HEAD" && !headers.has("origin")) {
    headers.set("origin", DEFAULT_ORIGIN)
  }
  if (init.rawBody !== undefined) {
    if (!headers.has("content-type")) headers.set("content-type", "application/json")
    return new Request(`${DEFAULT_ORIGIN}${urlPath}`, { method, headers, body: init.rawBody })
  }
  if (init.body !== undefined) {
    headers.set("content-type", "application/json")
    return new Request(`${DEFAULT_ORIGIN}${urlPath}`, {
      method,
      headers,
      body: JSON.stringify(init.body),
    })
  }
  return new Request(`${DEFAULT_ORIGIN}${urlPath}`, { method, headers })
}

async function createAuthedUser(input: {
  readonly email: string
  readonly name: string
  readonly staffRole?: "none" | "finance" | "operations"
  readonly companyName?: string
}) {
  const auth = getAuth()
  const prisma = getPrismaClient()
  const password = "Password123!"

  const signUpRes = await auth.api.signUpEmail({
    body: { email: input.email, password, name: input.name },
    asResponse: true,
  })
  const signUpBody = (await signUpRes.json()) as { user: { id: string } }
  const userId = signUpBody.user.id

  await prisma.user.update({
    where: { id: userId },
    data: {
      emailVerified: true,
      ...(input.staffRole && input.staffRole !== "none" ? { staffRole: input.staffRole } : {}),
    },
  })

  const signInRes = await auth.api.signInEmail({
    body: { email: input.email, password },
    asResponse: true,
  })
  const cookie = extractCookieHeader(signInRes.headers)

  let companyId: string | null = null
  if (input.companyName) {
    const onboarding = await createCompanyOnboarding(
      new PrismaIdentityRepository(),
      {
        userId,
        email: input.email,
        name: input.name,
        emailVerified: true,
        twoFactorEnabled: false,
        staffRole: "none",
        sessionId: randomUUID(),
        sessionTwoFactorVerifiedAt: null,
        deletedAt: null,
        memberships: [],
        staffAssignedCompanyIds: [],
        activeCompanyId: null,
      },
      {
        name: input.companyName,
        country: "Nigeria",
        defaultService: "Air freight",
        addressLine1: "10 Marina Road",
        city: "Lagos",
        requestId: randomUUID(),
      },
    )
    companyId = onboarding.id
  }

  return { userId, cookie, companyId }
}

async function grantVerifiedStaffSession(userId: string, cookie: string, companyIds: string[]) {
  const prisma = getPrismaClient()
  const pool = getPgPool()
  const rawToken = cookie.split("better-auth.session_token=")[1]?.split(";")[0]?.split(".")[0] ?? ""
  if (rawToken && pool) {
    await pool.query(`UPDATE session SET two_factor_verified_at = now() WHERE token = $1`, [
      rawToken,
    ])
  }
  await prisma.user.update({ where: { id: userId }, data: { twoFactorEnabled: true } })
  for (const companyId of companyIds) {
    await prisma.staffAssignment.create({ data: { userId, companyId } })
  }
}

describe("R5 online payments, webhooks, reconciliation, and refunds (PostgreSQL integration)", () => {
  const createdCompanyIds: string[] = []
  const createdUserIds: string[] = []
  let tempSandboxDir = ""

  afterAll(async () => {
    const prisma = getPrismaClient()
    if (createdCompanyIds.length > 0) {
      const [invRows, attRows, rfdRows] = await Promise.all([
        prisma.invoice.findMany({
          where: { companyId: { in: createdCompanyIds } },
          select: { id: true },
        }),
        prisma.paymentAttempt.findMany({
          where: { companyId: { in: createdCompanyIds } },
          select: { id: true },
        }),
        prisma.refundRequest.findMany({
          where: { companyId: { in: createdCompanyIds } },
          select: { id: true },
        }),
      ])
      const aggregateIds = [
        ...createdCompanyIds,
        ...invRows.map((r) => r.id),
        ...attRows.map((r) => r.id),
        ...rfdRows.map((r) => r.id),
      ]
      if (aggregateIds.length > 0) {
        await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: aggregateIds } } })
      }
      await prisma.refundTransaction.deleteMany({
        where: { companyId: { in: createdCompanyIds } },
      })
      await prisma.refundRequest.deleteMany({
        where: { companyId: { in: createdCompanyIds } },
      })
      await prisma.paymentEvent.deleteMany({
        where: { paymentAttempt: { companyId: { in: createdCompanyIds } } },
      })
      await prisma.paymentAttempt.deleteMany({
        where: { companyId: { in: createdCompanyIds } },
      })
      await prisma.receipt.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
      await prisma.settlement.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
      await prisma.invoice.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
      await prisma.exceptionItem.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
      await prisma.notification.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
      await prisma.billingProfile.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
      await prisma.staffAssignment.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
      await prisma.companyMembership.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
      await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } })
      await prisma.webhookEvent.deleteMany({
        where: { provider: "sandbox", externalEventId: { contains: "evt_" } },
      })
    }
    if (createdUserIds.length > 0) {
      await prisma.auditEvent.deleteMany({ where: { actorId: { in: createdUserIds } } })
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    }
    if (tempSandboxDir) {
      await rm(tempSandboxDir, { recursive: true, force: true })
    }
    await disconnectPrismaClient()
    await closePgPool()
  })

  it("enforces fail-closed unconfigured checkout, idempotent sandbox checkout, spoofed query immunity, signed webhooks, finance reconcile, unmatched capture exceptions, cumulative over-refund locks, and dual-finance refund approval", async () => {
    tempSandboxDir = await mkdtemp(path.join(os.tmpdir(), "shipswift-r5-int-"))
    const prevProvider = process.env.PAYMENT_PROVIDER
    const prevSecret = process.env.SANDBOX_PAYMENT_WEBHOOK_SECRET
    const prevDir = process.env.SANDBOX_PAYMENT_DIR
    const tag = Date.now()
    const webhookSecret = "int-sandbox-webhook-secret"

    try {
      const cust1 = await createAuthedUser({
        email: `r5-c1-${tag}@shipswift.example`,
        name: "R5 Customer One",
        companyName: `R5 Logistics Co ${tag}`,
      })
      const cust2 = await createAuthedUser({
        email: `r5-c2-${tag}@shipswift.example`,
        name: "R5 Customer Two",
        companyName: `R5 Other Co ${tag}`,
      })
      const fin1 = await createAuthedUser({
        email: `r5-fin1-${tag}@shipswift.example`,
        name: "R5 Finance One",
        staffRole: "finance",
      })
      const fin2 = await createAuthedUser({
        email: `r5-fin2-${tag}@shipswift.example`,
        name: "R5 Finance Two",
        staffRole: "finance",
      })

      createdCompanyIds.push(cust1.companyId!, cust2.companyId!)
      createdUserIds.push(cust1.userId, cust2.userId, fin1.userId, fin2.userId)
      await grantVerifiedStaffSession(fin1.userId, fin1.cookie, [cust1.companyId!])
      await grantVerifiedStaffSession(fin2.userId, fin2.cookie, [cust1.companyId!])

      // Helper to issue an invoice for cust1
      async function createAndIssueInvoice(amountMinor: number, numberSuffix: string) {
        const createRes = await createInvoiceRoute(
          apiRequest("/api/v1/invoices", {
            method: "POST",
            cookie: fin1.cookie,
            headers: { "idempotency-key": `inv-create-${tag}-${numberSuffix}` },
            body: {
              invoiceNumber: `INV-R5-${tag}-${numberSuffix}`,
              companyId: cust1.companyId,
              currency: "USD",
              dueDate: "2026-12-31",
              lines: [
                {
                  kind: "customer_charge",
                  description: "Air freight leg",
                  quantity: 1,
                  unitAmountMinor: amountMinor,
                },
              ],
            },
          }),
        )
        expect(createRes.status).toBe(201)
        const inv = ((await createRes.json()) as { data: { id: string } }).data
        const issueRes = await issueInvoiceRoute(
          apiRequest(`/api/v1/invoices/${inv.id}/issue`, { method: "POST", cookie: fin1.cookie }),
          { params: Promise.resolve({ invoiceId: inv.id }) },
        )
        expect(issueRes.status).toBe(200)
        return inv.id
      }

      const invoice1Id = await createAndIssueInvoice(10_000, "A")

      // 1. Fail closed when PAYMENT_PROVIDER=none
      process.env.PAYMENT_PROVIDER = "none"
      resetServerEnvCache()
      const unconfiguredRes = await checkoutInvoiceRoute(
        apiRequest(`/api/v1/invoices/${invoice1Id}/checkout`, {
          method: "POST",
          cookie: cust1.cookie,
          headers: { "idempotency-key": `chk-none-${tag}` },
          body: {},
        }),
        { params: Promise.resolve({ invoiceId: invoice1Id }) },
      )
      expect(unconfiguredRes.status).toBe(409)

      // Enable Sandbox provider
      process.env.PAYMENT_PROVIDER = "sandbox"
      process.env.SANDBOX_PAYMENT_WEBHOOK_SECRET = webhookSecret
      process.env.SANDBOX_PAYMENT_DIR = tempSandboxDir
      resetServerEnvCache()

      // 2. Cross-company checkout forbidden (403)
      const crossCompanyRes = await checkoutInvoiceRoute(
        apiRequest(`/api/v1/invoices/${invoice1Id}/checkout`, {
          method: "POST",
          cookie: cust2.cookie,
          headers: { "idempotency-key": `chk-cross-${tag}` },
          body: {},
        }),
        { params: Promise.resolve({ invoiceId: invoice1Id }) },
      )
      expect(crossCompanyRes.status).toBe(403)

      // 3. Idempotent checkout creation & mismatch check
      const startCheckout = () =>
        checkoutInvoiceRoute(
          apiRequest(`/api/v1/invoices/${invoice1Id}/checkout`, {
            method: "POST",
            cookie: cust1.cookie,
            headers: { "idempotency-key": `chk-idemp-${tag}` },
            body: { amountMinor: 10_000, portal: "client" },
          }),
          { params: Promise.resolve({ invoiceId: invoice1Id }) },
        )
      const results = await Promise.all([startCheckout(), startCheckout()])
      expect(results.map((res) => res.status).sort()).toEqual([200, 201])
      const chk1 = results.find((res) => res.status === 201)!
      expect(await readdir(path.join(tempSandboxDir, "sessions"))).toHaveLength(1)
      const attempt1 = (
        (await chk1.json()) as {
          data: { id: string; providerSessionId: string; providerPaymentId: string; status: string }
        }
      ).data
      expect(attempt1.status).toBe("pending")

      const chkReplay = await checkoutInvoiceRoute(
        apiRequest(`/api/v1/invoices/${invoice1Id}/checkout`, {
          method: "POST",
          cookie: cust1.cookie,
          headers: { "idempotency-key": `chk-idemp-${tag}` },
          body: { amountMinor: 10_000, portal: "client" },
        }),
        { params: Promise.resolve({ invoiceId: invoice1Id }) },
      )
      expect(chkReplay.status).toBe(200)
      const replayAttempt = ((await chkReplay.json()) as { data: { id: string } }).data
      expect(replayAttempt.id).toBe(attempt1.id)

      const chkMismatch = await checkoutInvoiceRoute(
        apiRequest(`/api/v1/invoices/${invoice1Id}/checkout`, {
          method: "POST",
          cookie: cust1.cookie,
          headers: { "idempotency-key": `chk-idemp-${tag}` },
          body: { amountMinor: 5_000, portal: "client" },
        }),
        { params: Promise.resolve({ invoiceId: invoice1Id }) },
      )
      expect(chkMismatch.status).toBe(409)

      // 4. Spoofed query parameter (?paid=true) never marks payment succeeded
      const spoofedGet = await getPaymentRoute(
        apiRequest(`/api/v1/payments/${attempt1.id}?paid=true&status=succeeded`, {
          cookie: cust1.cookie,
        }),
        { params: Promise.resolve({ paymentId: attempt1.id }) },
      )
      expect(spoofedGet.status).toBe(200)
      expect(((await spoofedGet.json()) as { data: { status: string } }).data.status).toBe(
        "pending",
      )

      // 5. Bad webhook signature rejected (401)
      const webhookPayload = JSON.stringify({
        externalEventId: `evt_succeed_${tag}`,
        eventType: "payment.succeeded",
        paymentAttemptId: attempt1.id,
        providerSessionId: attempt1.providerSessionId,
        providerPaymentId: attempt1.providerPaymentId,
        status: "succeeded",
        amountMinor: 10_000,
        currency: "USD",
        occurredAt: new Date().toISOString(),
      })
      const badWebhookRes = await paymentWebhookRoute(
        apiRequest("/api/v1/webhooks/payments/sandbox", {
          method: "POST",
          rawBody: webhookPayload,
          headers: { "x-shipswift-payment-signature": "t=1,v1=invalid" },
        }),
        { params: Promise.resolve({ provider: "sandbox" }) },
      )
      expect(badWebhookRes.status).toBe(401)

      // 6. Valid webhook + concurrent duplicate + delayed failure webhook
      const sigOk = signSandboxWebhook(webhookPayload, webhookSecret)
      const [wh1, whDup] = await Promise.all([
        paymentWebhookRoute(
          apiRequest("/api/v1/webhooks/payments/sandbox", {
            method: "POST",
            rawBody: webhookPayload,
            headers: { "x-shipswift-payment-signature": sigOk },
          }),
          { params: Promise.resolve({ provider: "sandbox" }) },
        ),
        paymentWebhookRoute(
          apiRequest("/api/v1/webhooks/payments/sandbox", {
            method: "POST",
            rawBody: webhookPayload,
            headers: { "x-shipswift-payment-signature": sigOk },
          }),
          { params: Promise.resolve({ provider: "sandbox" }) },
        ),
      ])
      expect(wh1.status).toBe(200)
      expect(whDup.status).toBe(200)

      // Delayed failure webhook must NOT revert captured invoice/payment
      const failPayload = JSON.stringify({
        externalEventId: `evt_late_fail_${tag}`,
        eventType: "payment.failed",
        paymentAttemptId: attempt1.id,
        providerSessionId: attempt1.providerSessionId,
        status: "failed",
        failureCode: "delayed_timeout",
        failureMessage: "Late failure event",
        occurredAt: new Date().toISOString(),
      })
      const lateFailRes = await paymentWebhookRoute(
        apiRequest("/api/v1/webhooks/payments/sandbox", {
          method: "POST",
          rawBody: failPayload,
          headers: {
            "x-shipswift-payment-signature": signSandboxWebhook(failPayload, webhookSecret),
          },
        }),
        { params: Promise.resolve({ provider: "sandbox" }) },
      )
      expect(lateFailRes.status).toBe(200)

      const inv1AfterPay = (
        (await (
          await getInvoiceRoute(
            apiRequest(`/api/v1/invoices/${invoice1Id}`, { cookie: cust1.cookie }),
            { params: Promise.resolve({ invoiceId: invoice1Id }) },
          )
        ).json()) as {
          data: { status: string; settledMinor: number; settlements: { id: string }[] }
        }
      ).data
      expect(inv1AfterPay.status).toBe("paid")
      expect(inv1AfterPay.settledMinor).toBe(10_000)
      expect(inv1AfterPay.settlements).toHaveLength(1)

      // 7. Delayed-webhook reconciliation + provider preservation when default PAYMENT_PROVIDER changes
      const invoice2Id = await createAndIssueInvoice(8_000, "B")
      const chk2 = await checkoutInvoiceRoute(
        apiRequest(`/api/v1/invoices/${invoice2Id}/checkout`, {
          method: "POST",
          cookie: cust1.cookie,
          headers: { "idempotency-key": `chk-rec-${tag}` },
          body: { amountMinor: 8_000, portal: "client" },
        }),
        { params: Promise.resolve({ invoiceId: invoice2Id }) },
      )
      const attempt2 = (
        (await chk2.json()) as {
          data: { id: string; providerSessionId: string }
        }
      ).data

      // External provider completes without emitting webhook
      const sbxSilent = await sandboxCheckoutRoute(
        apiRequest("/api/v1/payments/sandbox-checkout", {
          method: "POST",
          body: { sessionId: attempt2.providerSessionId, action: "succeed", emitWebhook: false },
        }),
      )
      expect(sbxSilent.status).toBe(200)

      // Switch default provider away from sandbox — existing attempt2 MUST still reconcile via "sandbox"!
      process.env.PAYMENT_PROVIDER = "none"
      resetServerEnvCache()

      const recRes = await reconcilePaymentRoute(
        apiRequest(`/api/v1/payments/${attempt2.id}/reconcile`, {
          method: "POST",
          cookie: fin1.cookie,
          body: {},
        }),
        { params: Promise.resolve({ paymentId: attempt2.id }) },
      )
      expect(recRes.status).toBe(200)
      const recJson = (await recRes.json()) as {
        data: { paymentAttempt: { status: string; receiptId: string | null } }
      }
      expect(recJson.data.paymentAttempt.status).toBe("succeeded")
      expect(recJson.data.paymentAttempt.receiptId).toBeTruthy()

      // Restore sandbox for remaining tests
      process.env.PAYMENT_PROVIDER = "sandbox"
      resetServerEnvCache()

      // 8. Concurrent settlement + late capture opens unmatched_settlement exception without over-crediting
      const invoice3Id = await createAndIssueInvoice(6_000, "C")
      const chk3 = await checkoutInvoiceRoute(
        apiRequest(`/api/v1/invoices/${invoice3Id}/checkout`, {
          method: "POST",
          cookie: cust1.cookie,
          headers: { "idempotency-key": `chk-unmatch-${tag}` },
          body: { amountMinor: 6_000, portal: "client" },
        }),
        { params: Promise.resolve({ invoiceId: invoice3Id }) },
      )
      const attempt3 = (
        (await chk3.json()) as {
          data: { id: string; providerSessionId: string; providerPaymentId: string }
        }
      ).data

      // Offline bank transfer settles invoice3 first
      const manualRes = await recordSettlementRoute(
        apiRequest(`/api/v1/invoices/${invoice3Id}/settlements`, {
          method: "POST",
          cookie: fin1.cookie,
          headers: { "idempotency-key": `manual-settle-${tag}` },
          body: {
            amountMinor: 6_000,
            method: "bank_transfer",
            externalReference: `WIRE-${tag}`,
            settledAt: "2026-12-14",
            evidenceNotes: "Confirmed bank wire before online capture arrived",
          },
        }),
        { params: Promise.resolve({ invoiceId: invoice3Id }) },
      )
      expect(manualRes.status).toBe(201)

      // Late online capture webhook arrives -> opens unmatched_settlement exception, settledMinor stays 6_000!
      const dupCaptureBody = JSON.stringify({
        externalEventId: `evt_dup_capture_${tag}`,
        eventType: "payment.succeeded",
        paymentAttemptId: attempt3.id,
        providerSessionId: attempt3.providerSessionId,
        providerPaymentId: attempt3.providerPaymentId,
        status: "succeeded",
        amountMinor: 6_000,
        currency: "USD",
        occurredAt: new Date().toISOString(),
      })
      const unmatchWh = await paymentWebhookRoute(
        apiRequest("/api/v1/webhooks/payments/sandbox", {
          method: "POST",
          rawBody: dupCaptureBody,
          headers: {
            "x-shipswift-payment-signature": signSandboxWebhook(dupCaptureBody, webhookSecret),
          },
        }),
        { params: Promise.resolve({ provider: "sandbox" }) },
      )
      expect(unmatchWh.status).toBe(200)
      const unmatchData = (
        (await unmatchWh.json()) as {
          data: { unmatchedExceptionOpened: boolean }
        }
      ).data
      expect(unmatchData.unmatchedExceptionOpened).toBe(true)

      const inv3Check = (
        (await (
          await getInvoiceRoute(
            apiRequest(`/api/v1/invoices/${invoice3Id}`, { cookie: fin1.cookie }),
            { params: Promise.resolve({ invoiceId: invoice3Id }) },
          )
        ).json()) as { data: { settledMinor: number; settlements: unknown[] } }
      ).data
      expect(inv3Check.settledMinor).toBe(6_000)
      expect(inv3Check.settlements).toHaveLength(1)

      // 9. Cumulative over-refund guard + distinct dual-finance approval + partial & full refund balance update on invoice1 ($100)
      const rfCreateA = await createRefundRoute(
        apiRequest("/api/v1/refunds", {
          method: "POST",
          cookie: cust1.cookie,
          headers: { "idempotency-key": `rfd-a-${tag}` },
          body: {
            invoiceId: invoice1Id,
            requestedAmountMinor: 4_000,
            reason: "Partial carton adjustment refund request",
          },
        }),
      )
      expect(rfCreateA.status).toBe(201)
      const refundA = ((await rfCreateA.json()) as { data: { id: string } }).data

      const rfCreateB = await createRefundRoute(
        apiRequest("/api/v1/refunds", {
          method: "POST",
          cookie: cust1.cookie,
          headers: { "idempotency-key": `rfd-b-${tag}` },
          body: {
            invoiceId: invoice1Id,
            paymentAttemptId: attempt1.id,
            requestedAmountMinor: 7_000,
            reason: "Second concurrent refund request exceeding total when combined",
          },
        }),
      )
      expect(rfCreateB.status).toBe(201)
      const refundB = ((await rfCreateB.json()) as { data: { id: string } }).data

      // Fin1 prepares refundA ($40)
      const prepA = await decideRefundRoute(
        apiRequest(`/api/v1/refunds/${refundA.id}/decision`, {
          method: "POST",
          cookie: fin1.cookie,
          body: {
            action: "prepare",
            approvedAmountMinor: 4_000,
            decisionNote: "Verified partial refund eligibility",
          },
        }),
        { params: Promise.resolve({ refundId: refundA.id }) },
      )
      expect(prepA.status).toBe(200)

      // Self-approval by Fin1 MUST fail (409)
      const selfApproveA = await decideRefundRoute(
        apiRequest(`/api/v1/refunds/${refundA.id}/decision`, {
          method: "POST",
          cookie: fin1.cookie,
          headers: { "idempotency-key": `rfd-app-self-${tag}` },
          body: {
            action: "approve",
            decisionNote: "Trying to self approve",
            expectedApprovedAmountMinor: 4_000,
          },
        }),
        { params: Promise.resolve({ refundId: refundA.id }) },
      )
      expect(selfApproveA.status).toBe(409)

      // Tampering with amount by Fin2 MUST fail (409)
      const tamperApproveA = await decideRefundRoute(
        apiRequest(`/api/v1/refunds/${refundA.id}/decision`, {
          method: "POST",
          cookie: fin2.cookie,
          headers: { "idempotency-key": `rfd-app-tamper-${tag}` },
          body: {
            action: "approve",
            decisionNote: "Altered amount",
            expectedApprovedAmountMinor: 3_500,
          },
        }),
        { params: Promise.resolve({ refundId: refundA.id }) },
      )
      expect(tamperApproveA.status).toBe(409)

      // Distinct second finance lead Fin2 approves refundA ($40)
      const approveA = await decideRefundRoute(
        apiRequest(`/api/v1/refunds/${refundA.id}/decision`, {
          method: "POST",
          cookie: fin2.cookie,
          headers: { "idempotency-key": `rfd-app-a-${tag}` },
          body: {
            action: "approve",
            decisionNote: "Independent approval granted",
            expectedApprovedAmountMinor: 4_000,
          },
        }),
        { params: Promise.resolve({ refundId: refundA.id }) },
      )
      expect(approveA.status).toBe(200)
      const refundADone = (
        (await approveA.json()) as {
          data: { status: string; refundedMinor: number }
        }
      ).data
      expect(refundADone.status).toBe("succeeded")
      expect(refundADone.refundedMinor).toBe(4_000)

      const db = getPrismaClient()
      expect(
        await db.refundTransaction.findFirstOrThrow({ where: { refundRequestId: refundA.id } }),
      ).toMatchObject({ provider: "sandbox", paymentAttemptId: attempt1.id, status: "succeeded" })
      // Invoice1 now has netSettled=6000, status="partially_paid", remainingBalance=4000, refundable=6000
      const inv1AfterPartialRefund = (
        (await (
          await getInvoiceRoute(
            apiRequest(`/api/v1/invoices/${invoice1Id}`, { cookie: cust1.cookie }),
            { params: Promise.resolve({ invoiceId: invoice1Id }) },
          )
        ).json()) as {
          data: {
            status: string
            refundedMinor: number
            netSettledMinor: number
            remainingBalanceMinor: number
            refundableBalanceMinor: number
          }
        }
      ).data
      expect(inv1AfterPartialRefund.status).toBe("partially_paid")
      expect(inv1AfterPartialRefund.refundedMinor).toBe(4_000)
      expect(inv1AfterPartialRefund.netSettledMinor).toBe(6_000)
      expect(inv1AfterPartialRefund.remainingBalanceMinor).toBe(4_000)
      expect(inv1AfterPartialRefund.refundableBalanceMinor).toBe(6_000)

      // Preparing refundB for $70 (exceeds $60 remaining!) MUST fail (409)
      const prepOver = await decideRefundRoute(
        apiRequest(`/api/v1/refunds/${refundB.id}/decision`, {
          method: "POST",
          cookie: fin1.cookie,
          body: {
            action: "prepare",
            approvedAmountMinor: 7_000,
            decisionNote: "Over-refund attempt",
          },
        }),
        { params: Promise.resolve({ refundId: refundB.id }) },
      )
      expect(prepOver.status).toBe(409)

      // Fin1 prepares refundB for remaining $60 -> Fin2 approves -> full refund leaves invoice "issued" with 10_000 remaining
      const prepExact = await decideRefundRoute(
        apiRequest(`/api/v1/refunds/${refundB.id}/decision`, {
          method: "POST",
          cookie: fin1.cookie,
          body: {
            action: "prepare",
            approvedAmountMinor: 6_000,
            decisionNote: "Adjusted to exact remaining refundable balance",
          },
        }),
        { params: Promise.resolve({ refundId: refundB.id }) },
      )
      expect(prepExact.status).toBe(200)

      const approveB = await decideRefundRoute(
        apiRequest(`/api/v1/refunds/${refundB.id}/decision`, {
          method: "POST",
          cookie: fin2.cookie,
          headers: { "idempotency-key": `rfd-app-b-${tag}` },
          body: {
            action: "approve",
            decisionNote: "Final full refund approval",
            expectedApprovedAmountMinor: 6_000,
          },
        }),
        { params: Promise.resolve({ refundId: refundB.id }) },
      )
      expect(approveB.status).toBe(200)

      const inv1AfterFullRefund = (
        (await (
          await getInvoiceRoute(
            apiRequest(`/api/v1/invoices/${invoice1Id}`, { cookie: cust1.cookie }),
            { params: Promise.resolve({ invoiceId: invoice1Id }) },
          )
        ).json()) as {
          data: { status: string; refundedMinor: number; remainingBalanceMinor: number }
        }
      ).data
      expect(inv1AfterFullRefund.status).toBe("issued")
      expect(inv1AfterFullRefund.refundedMinor).toBe(10_000)
      expect(inv1AfterFullRefund.remainingBalanceMinor).toBe(10_000)

      const requestRefund = async (
        invoiceId: string,
        paymentAttemptId: string | undefined,
        amount: number,
      ) =>
        createRefundRoute(
          apiRequest("/api/v1/refunds", {
            method: "POST",
            cookie: cust1.cookie,
            headers: { "idempotency-key": randomUUID() },
            body: {
              invoiceId,
              paymentAttemptId,
              requestedAmountMinor: amount,
              reason: "Verified shipping adjustment",
            },
          }),
        )
      const executeRefund = async (
        invoiceId: string,
        paymentAttemptId: string | undefined,
        amount: number,
      ) => {
        const res = await requestRefund(invoiceId, paymentAttemptId, amount)
        expect(res.status).toBe(201)
        const refundId = (await res.json()).data.id as string
        const decide = (cookie: string, body: Record<string, unknown>) =>
          decideRefundRoute(
            apiRequest("/api/v1/refunds/" + refundId + "/decision", {
              method: "POST",
              cookie,
              headers: { "idempotency-key": "approve-" + refundId },
              body: { ...body, decisionNote: "Verified adjustment review" },
            }),
            { params: Promise.resolve({ refundId }) },
          )
        expect(
          (await decide(fin1.cookie, { action: "prepare", approvedAmountMinor: amount })).status,
        ).toBe(200)
        const approval = { action: "approve", expectedApprovedAmountMinor: amount }
        expect((await decide(fin2.cookie, approval)).status).toBe(200)
        expect((await decide(fin2.cookie, approval)).status).toBe(200)
        return db.refundTransaction.findFirstOrThrow({ where: { refundRequestId: refundId } })
      }

      // Refunding a duplicate capture must leave the paid bank settlement untouched.
      await executeRefund(invoice3Id, attempt3.id, 2500)
      await executeRefund(invoice3Id, attempt3.id, 3500)
      expect(await db.invoice.findUniqueOrThrow({ where: { id: invoice3Id } })).toMatchObject({
        status: "paid",
        settledMinor: 6000,
        refundedMinor: 0,
      })
      expect(
        await db.paymentAttempt.findUniqueOrThrow({ where: { id: attempt3.id } }),
      ).toMatchObject({ refundedMinor: 6000, settlementId: null })
      expect(
        await db.exceptionItem.count({
          where: { activeDedupeKey: "unmatched_settlement:payment_attempt:" + attempt3.id },
        }),
      ).toBe(0)
      expect(await executeRefund(invoice3Id, undefined, 1000)).toMatchObject({
        status: "succeeded",
        provider: "manual",
      })

      const original = SandboxPaymentGateway.prototype.createRefund
      const spy = vi.spyOn(SandboxPaymentGateway.prototype, "createRefund")
      let providerRefundId = ""
      try {
        // Provider accepted the refund before the connection broke.
        spy.mockImplementationOnce(async function (this: SandboxPaymentGateway, input) {
          const result = await original.call(this, input)
          providerRefundId = result.providerRefundId
          throw new Error("Response lost")
        })
        const uncertain = await executeRefund(invoice2Id, attempt2.id, 2000)
        expect(spy).toHaveBeenCalledTimes(1)
        expect(uncertain).toMatchObject({
          status: "pending",
          failureCode: "refund_outcome_unknown",
        })
        expect((await requestRefund(invoice2Id, attempt2.id, 6001)).status).toBe(409)
        const payload = JSON.stringify({
          externalEventId: "evt_refund_" + tag,
          eventType: "refund.succeeded",
          refundTransactionId: uncertain.id,
          providerRefundId,
          status: "succeeded",
          amountMinor: 2000,
          currency: "USD",
        })
        const confirm = () =>
          paymentWebhookRoute(
            apiRequest("/api/v1/webhooks/payments/sandbox", {
              method: "POST",
              rawBody: payload,
              headers: {
                "x-shipswift-payment-signature": signSandboxWebhook(payload, webhookSecret),
              },
            }),
            { params: Promise.resolve({ provider: "sandbox" }) },
          )
        expect((await confirm()).status).toBe(200)
        expect((await confirm()).status).toBe(200)
        // Invalid results keep the reservation. The worker can recover the original provider record.
        for (const change of [{ amountMinor: 999 }, { currency: "EUR" }, { currency: null }]) {
          spy.mockImplementationOnce(async function (this: SandboxPaymentGateway, input) {
            return { ...(await original.call(this, input)), ...change }
          })
          expect(await executeRefund(invoice2Id, attempt2.id, 1000)).toMatchObject({
            status: "pending",
            failureCode: "refund_result_mismatch",
          })
        }
        expect(
          (await db.invoice.findUniqueOrThrow({ where: { id: invoice2Id } })).refundedMinor,
        ).toBe(2000)
        expect((await requestRefund(invoice2Id, attempt2.id, 3001)).status).toBe(409)
        const runtime = createWorkerRuntime()
        expect((await runtime.reconcilePayments()).updated).toBeGreaterThanOrEqual(3)
        expect(
          (await db.invoice.findUniqueOrThrow({ where: { id: invoice2Id } })).refundedMinor,
        ).toBe(5000)
        spy.mockImplementationOnce(async function (this: SandboxPaymentGateway, input) {
          const result = await original.call(this, input)
          providerRefundId = result.providerRefundId
          throw new Error("Response lost")
        })
        const lost = await executeRefund(invoice2Id, attempt2.id, 1000)
        const lookup = (reference: string) =>
          decideRefundRoute(
            apiRequest("/api/v1/refunds/" + lost.refundRequestId + "/decision", {
              method: "POST",
              cookie: fin2.cookie,
              body: { action: "reconcile", providerRefundId: reference },
            }),
            { params: Promise.resolve({ refundId: lost.refundRequestId }) },
          )
        const other = await db.refundTransaction.findFirstOrThrow({
          where: { refundRequestId: refundA.id },
        })
        expect((await lookup(other.providerRefundId!)).status).toBe(409)
        expect((await lookup(providerRefundId)).status).toBe(200)
        expect(
          (await db.invoice.findUniqueOrThrow({ where: { id: invoice2Id } })).refundedMinor,
        ).toBe(6000)
        expect(spy).toHaveBeenCalledTimes(5)
      } finally {
        spy.mockRestore()
      }

      // Two missed webhooks must settle independently. An unbound refund must not
      // guess which of two eligible payments to send money back to.
      const splitInvoice = await createAndIssueInvoice(8000, "split")
      const startPartial = async () => {
        const res = await checkoutInvoiceRoute(
          apiRequest("/api/v1/invoices/" + splitInvoice + "/checkout", {
            method: "POST",
            cookie: cust1.cookie,
            headers: { "idempotency-key": randomUUID() },
            body: { amountMinor: 4000 },
          }),
          { params: Promise.resolve({ invoiceId: splitInvoice }) },
        )
        expect(res.status).toBe(201)
        const attempt = (await res.json()).data as { id: string; providerSessionId: string }
        const capture = await sandboxCheckoutRoute(
          apiRequest("/api/v1/payments/sandbox-checkout", {
            method: "POST",
            body: { sessionId: attempt.providerSessionId, action: "succeed", emitWebhook: false },
          }),
        )
        expect(capture.status).toBe(200)
        return attempt.id
      }
      const first = await startPartial()
      const second = await startPartial()
      process.env.PAYMENT_PROVIDER = "none"
      resetServerEnvCache()
      const worker = createWorkerRuntime()
      expect((await worker.reconcilePayments()).updated).toBeGreaterThanOrEqual(2)
      await worker.reconcilePayments()
      expect(await db.settlement.count({ where: { invoiceId: splitInvoice } })).toBe(2)
      expect((await requestRefund(splitInvoice, undefined, 1000)).status).toBe(409)
      expect(await executeRefund(splitInvoice, second, 1000)).toMatchObject({
        provider: "sandbox",
        paymentAttemptId: second,
      })
      expect(
        (await db.paymentAttempt.findUniqueOrThrow({ where: { id: first } })).refundedMinor,
      ).toBe(0)
      expect(
        (await db.paymentAttempt.findUniqueOrThrow({ where: { id: second } })).refundedMinor,
      ).toBe(1000)

      // Missing Idempotency-Key on createRefund returns 422
      const missingKeyRefund = await createRefundRoute(
        apiRequest("/api/v1/refunds", {
          method: "POST",
          cookie: cust1.cookie,
          body: {
            invoiceId: splitInvoice,
            paymentAttemptId: second,
            requestedAmountMinor: 500,
            reason: "Missing key check",
          },
        }),
      )
      expect(missingKeyRefund.status).toBe(422)

      // List & get refunds & cursor pagination + dashboard summary isolation
      const listCust1 = await listRefundsRoute(
        apiRequest("/api/v1/refunds?limit=1", { cookie: cust1.cookie }),
      )
      expect(listCust1.status).toBe(200)
      const page1Json = (await listCust1.json()) as {
        data: Array<{ id: string }>
        page: { nextCursor: string | null }
      }
      expect(page1Json.data).toHaveLength(1)
      expect(page1Json.page.nextCursor).toBeTruthy()
      const listCust1Page2 = await listRefundsRoute(
        apiRequest(
          `/api/v1/refunds?limit=1&cursor=${encodeURIComponent(page1Json.page.nextCursor!)}`,
          { cookie: cust1.cookie },
        ),
      )
      expect(listCust1Page2.status).toBe(200)
      const page2Json = (await listCust1Page2.json()) as { data: Array<{ id: string }> }
      expect(page2Json.data).toHaveLength(1)
      expect(page2Json.data[0]?.id).not.toBe(page1Json.data[0]?.id)
      const listCust2 = await listRefundsRoute(
        apiRequest("/api/v1/refunds", { cookie: cust2.cookie }),
      )
      expect(((await listCust2.json()) as { data: unknown[] }).data).toHaveLength(0)

      const getForbidden = await getRefundRoute(
        apiRequest(`/api/v1/refunds/${refundA.id}`, { cookie: cust2.cookie }),
        { params: Promise.resolve({ refundId: refundA.id }) },
      )
      expect(getForbidden.status).toBe(403)

      const dashRes = await dashboardRoute(
        apiRequest("/api/v1/dashboard", { cookie: cust1.cookie }),
      )
      expect(dashRes.status).toBe(200)
    } finally {
      process.env.PAYMENT_PROVIDER = prevProvider
      process.env.SANDBOX_PAYMENT_WEBHOOK_SECRET = prevSecret
      process.env.SANDBOX_PAYMENT_DIR = prevDir
      resetServerEnvCache()
    }
  }, 30000)
})
