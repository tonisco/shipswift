import { createHmac } from "node:crypto"
import { writeFile } from "node:fs/promises"
import path from "node:path"

import { afterAll, describe, expect, it } from "vitest"

import { POST as decideClaimRoute } from "@/app/api/v1/claims/[claimId]/decision/route"
import { POST as addClaimMessageRoute } from "@/app/api/v1/claims/[claimId]/messages/route"
import { GET as getClaimRoute } from "@/app/api/v1/claims/[claimId]/route"
import { POST as createClaimRoute } from "@/app/api/v1/claims/route"
import { GET as dashboardRoute } from "@/app/api/v1/dashboard/route"
import { POST as completeDocumentRoute } from "@/app/api/v1/documents/[documentId]/complete/route"
import { POST as downloadDocumentRoute } from "@/app/api/v1/documents/[documentId]/download/route"
import { POST as reviewDocumentRoute } from "@/app/api/v1/documents/[documentId]/review/route"
import { GET as getDocumentRoute } from "@/app/api/v1/documents/[documentId]/route"
import { POST as createDocumentVersionRoute } from "@/app/api/v1/documents/[documentId]/versions/route"
import {
  GET as transferDownloadRoute,
  PUT as transferUploadRoute,
} from "@/app/api/v1/documents/transfer/[token]/route"
import { POST as initiateDocumentUploadRoute } from "@/app/api/v1/documents/uploads/route"
import { POST as decideDisputeRoute } from "@/app/api/v1/invoice-disputes/[disputeId]/decision/route"
import { POST as createDisputeRoute } from "@/app/api/v1/invoice-disputes/route"
import { POST as issueInvoiceRoute } from "@/app/api/v1/invoices/[invoiceId]/issue/route"
import {
  GET as getInvoiceRoute,
  PATCH as patchInvoiceRoute,
} from "@/app/api/v1/invoices/[invoiceId]/route"
import { POST as recordSettlementRoute } from "@/app/api/v1/invoices/[invoiceId]/settlements/route"
import { GET as listInvoicesRoute, POST as createInvoiceRoute } from "@/app/api/v1/invoices/route"
import { POST as createLossPolicyRoute } from "@/app/api/v1/loss-policies/route"
import { GET as getReceiptRoute } from "@/app/api/v1/receipts/[receiptId]/route"
import { POST as addTicketMessageRoute } from "@/app/api/v1/tickets/[ticketId]/messages/route"
import { GET as getTicketRoute } from "@/app/api/v1/tickets/[ticketId]/route"
import { POST as createTicketRoute } from "@/app/api/v1/tickets/route"
import { getAuth } from "@/server/auth/config"
import { createWorkerRuntime } from "@/server/composition/worker"
import { getServerEnv, resetServerEnvCache } from "@/server/config/env"
import { closePgPool, getPgPool } from "@/server/infrastructure/db"
import { disconnectPrismaClient, getPrismaClient } from "@/server/infrastructure/prisma"
import { createCompanyOnboarding } from "@/server/modules/identity/application/use-cases"
import type { ActorSessionContext } from "@/server/modules/identity/domain/access"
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

function decodeBase32(base32: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
  const normalized = base32.toUpperCase().replace(/=+$/g, "").replace(/\s+/g, "")
  let bits = 0
  let value = 0
  const bytes: number[] = []
  for (const char of normalized) {
    const idx = alphabet.indexOf(char)
    if (idx === -1) continue
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}

function generateTotpFromUri(totpUri: string): string {
  const secret = new URL(totpUri).searchParams.get("secret") ?? ""
  const key = decodeBase32(secret)
  const counter = Math.floor(Date.now() / 1000 / 30)
  const counterBuf = Buffer.alloc(8)
  counterBuf.writeBigUInt64BE(BigInt(counter))
  const hmac = createHmac("sha1", key).update(counterBuf).digest()
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f
  const code =
    (((hmac[offset] ?? 0) & 0x7f) << 24) |
    (((hmac[offset + 1] ?? 0) & 0xff) << 16) |
    (((hmac[offset + 2] ?? 0) & 0xff) << 8) |
    ((hmac[offset + 3] ?? 0) & 0xff)
  return String(code % 1_000_000).padStart(6, "0")
}

function mergeCookieHeaders(...cookieStrings: string[]): string {
  const jar = new Map<string, string>()
  for (const raw of cookieStrings) {
    for (const part of raw.split(";")) {
      const trimmed = part.trim()
      if (!trimmed) continue
      const eq = trimmed.indexOf("=")
      if (eq <= 0) continue
      const name = trimmed.slice(0, eq).trim()
      const val = trimmed.slice(eq + 1).trim()
      if (val.length === 0) {
        jar.delete(name)
      } else {
        jar.set(name, val)
      }
    }
  }
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ")
}

async function signUpAndEnroll(input: {
  readonly email: string
  readonly password: string
  readonly name: string
  readonly staffRole: "none" | "operations" | "finance" | "config_admin"
  readonly trackedUserIds: string[]
}): Promise<{ readonly userId: string; readonly cookie: string }> {
  const auth = getAuth()
  const prisma = getPrismaClient()
  const signUp = await auth.handler(
    new Request("http://localhost:3000/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify({ email: input.email, password: input.password, name: input.name }),
    }),
  )
  const payload = (await signUp.json()) as { user: { id: string } }
  const userId = payload.user.id
  input.trackedUserIds.push(userId)

  await prisma.user.update({
    where: { id: userId },
    data: { emailVerified: true, staffRole: input.staffRole },
  })

  const signIn = await auth.handler(
    new Request("http://localhost:3000/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify({ email: input.email, password: input.password }),
    }),
  )
  let cookie = mergeCookieHeaders(extractCookieHeader(signIn.headers))

  if (input.staffRole !== "none") {
    const enableTwoFactor = await auth.handler(
      new Request("http://localhost:3000/api/auth/two-factor/enable", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie,
        },
        body: JSON.stringify({ password: input.password, issuer: "ShipSwift" }),
      }),
    )
    cookie = mergeCookieHeaders(cookie, extractCookieHeader(enableTwoFactor.headers))
    const { totpURI } = (await enableTwoFactor.json()) as { totpURI: string }

    const verifyTotp = await auth.handler(
      new Request("http://localhost:3000/api/auth/two-factor/verify-totp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie,
        },
        body: JSON.stringify({ code: generateTotpFromUri(totpURI) }),
      }),
    )
    cookie = mergeCookieHeaders(cookie, extractCookieHeader(verifyTotp.headers))
  }

  return { userId, cookie }
}

async function cleanupR4Fixtures(input: {
  readonly companyIds: readonly string[]
  readonly userIds: readonly string[]
  readonly carrierIds: readonly string[]
}) {
  const prisma = getPrismaClient()
  const companyIds = [...input.companyIds]
  const userIds = [...input.userIds]
  const carrierIds = [...input.carrierIds]

  if (companyIds.length > 0) {
    const [docs, invoices, claims, disputes, tickets, shipments, bookings, quotes] =
      await Promise.all([
        prisma.document.findMany({
          where: { companyId: { in: companyIds } },
          select: { id: true },
        }),
        prisma.invoice.findMany({ where: { companyId: { in: companyIds } }, select: { id: true } }),
        prisma.claim.findMany({ where: { companyId: { in: companyIds } }, select: { id: true } }),
        prisma.invoiceDispute.findMany({
          where: { companyId: { in: companyIds } },
          select: { id: true },
        }),
        prisma.supportTicket.findMany({
          where: { companyId: { in: companyIds } },
          select: { id: true },
        }),
        prisma.shipment.findMany({
          where: { companyId: { in: companyIds } },
          select: { id: true },
        }),
        prisma.booking.findMany({ where: { companyId: { in: companyIds } }, select: { id: true } }),
        prisma.quoteRequest.findMany({
          where: { companyId: { in: companyIds } },
          select: { id: true },
        }),
      ])

    const aggregateIds = [
      ...docs.map((r) => r.id),
      ...invoices.map((r) => r.id),
      ...claims.map((r) => r.id),
      ...disputes.map((r) => r.id),
      ...tickets.map((r) => r.id),
      ...shipments.map((r) => r.id),
      ...bookings.map((r) => r.id),
      ...quotes.map((r) => r.id),
    ]

    if (aggregateIds.length > 0) {
      await prisma.outboxEvent.deleteMany({
        where: { aggregateId: { in: aggregateIds } },
      })
    }

    await prisma.receipt.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.settlement.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.invoiceDispute.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.document.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.invoice.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.claim.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.supportTicket.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.notification.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.exceptionItem.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.auditEvent.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.cargoInvoice.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.shipment.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.booking.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.quoteAcceptance.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.quoteRequest.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.company.deleteMany({ where: { id: { in: companyIds } } })
  }

  if (carrierIds.length > 0) {
    await prisma.carrier.deleteMany({ where: { id: { in: carrierIds } } })
  }

  if (userIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  }
}

describe("R4 documents, billing, loss sharing, claims, support, and worker integration", () => {
  const companyIds: string[] = []
  const userIds: string[] = []
  const carrierIds: string[] = []
  const createdPolicyIds: string[] = []
  let previousActivePolicyId: string | null = null

  afterAll(async () => {
    process.env.FILE_SCANNER_MODE = "local"
    resetServerEnvCache()
    await cleanupR4Fixtures({ companyIds, userIds, carrierIds })
    if (createdPolicyIds.length > 0) {
      const prisma = getPrismaClient()
      await prisma.lossPolicy
        .deleteMany({ where: { id: { in: createdPolicyIds } } })
        .catch(() => undefined)
      if (previousActivePolicyId) {
        await prisma.lossPolicy
          .updateMany({ where: { id: previousActivePolicyId }, data: { active: true } })
          .catch(() => undefined)
      }
    }
    await closePgPool()
    await disconnectPrismaClient()
  })

  it("enforces quarantine, clean downloads, immutable invoices, negative margin, settlements, receipts, dual-approval 20% claims, internal note redaction, and cross-company isolation", async () => {
    const prisma = getPrismaClient()
    const identityRepo = new PrismaIdentityRepository()
    const suffix = Date.now()
    const password = "Password123!"

    if (previousActivePolicyId === null) {
      const existingActive = await prisma.lossPolicy.findFirst({
        where: { active: true },
        select: { id: true },
      })
      previousActivePolicyId = existingActive?.id ?? null
    }

    const [customer, otherCustomer, opsStaff, finAssessor, finLead] = await Promise.all([
      signUpAndEnroll({
        email: `r4-cust-${suffix}@shipswift.example`,
        password,
        name: "R4 Customer Admin",
        staffRole: "none",
        trackedUserIds: userIds,
      }),
      signUpAndEnroll({
        email: `r4-other-${suffix}@shipswift.example`,
        password,
        name: "R4 Other Customer",
        staffRole: "none",
        trackedUserIds: userIds,
      }),
      signUpAndEnroll({
        email: `r4-ops-${suffix}@shipswift.example`,
        password,
        name: "R4 Ops Staff",
        staffRole: "operations",
        trackedUserIds: userIds,
      }),
      signUpAndEnroll({
        email: `r4-fin1-${suffix}@shipswift.example`,
        password,
        name: "R4 Finance Assessor",
        staffRole: "finance",
        trackedUserIds: userIds,
      }),
      signUpAndEnroll({
        email: `r4-fin2-${suffix}@shipswift.example`,
        password,
        name: "R4 Finance Lead",
        staffRole: "finance",
        trackedUserIds: userIds,
      }),
    ])

    const makeCustActor = (uid: string, email: string): ActorSessionContext => ({
      userId: uid,
      email,
      name: "Customer",
      emailVerified: true,
      staffRole: "none",
      twoFactorEnabled: true,
      sessionId: "s",
      sessionTwoFactorVerifiedAt: new Date(),
      deletedAt: null,
      activeCompanyId: null,
      memberships: [],
      staffAssignedCompanyIds: [],
    })

    const companyA = await createCompanyOnboarding(
      identityRepo,
      makeCustActor(customer.userId, `r4-cust-${suffix}@shipswift.example`),
      {
        name: `R4 Alpha Logistics ${suffix}`,
        country: "Nigeria",
        defaultService: "Ocean freight",
        requestId: `req-${suffix}`,
      },
    )
    const companyB = await createCompanyOnboarding(
      identityRepo,
      makeCustActor(otherCustomer.userId, `r4-other-${suffix}@shipswift.example`),
      {
        name: `R4 Beta Logistics ${suffix}`,
        country: "Ghana",
        defaultService: "Air freight",
        requestId: `req-${suffix}-b`,
      },
    )
    companyIds.push(companyA.id, companyB.id)

    await prisma.staffAssignment.createMany({
      data: [
        { userId: opsStaff.userId, companyId: companyA.id },
        { userId: finAssessor.userId, companyId: companyA.id },
        { userId: finLead.userId, companyId: companyA.id },
      ],
    })

    const carrier = await prisma.carrier.create({
      data: {
        name: `R4 Test Carrier ${suffix}`,
        service: "Ocean freight",
        contactEmail: "dispatch@carrier.example",
        status: "active",
      },
    })
    carrierIds.push(carrier.id)

    const quote = await prisma.quoteRequest.create({
      data: {
        reference: `QT-R4-${suffix}`,
        companyId: companyA.id,
        createdById: customer.userId,
        origin: "Lagos, Nigeria",
        destination: "Rotterdam, Netherlands",
        service: "Ocean freight",
        status: "accepted",
      },
    })

    const version = await prisma.quoteVersion.create({
      data: {
        quoteRequestId: quote.id,
        versionNumber: 1,
        status: "accepted",
        currency: "USD",
        totalAmountMinor: 100_000,
        estimatedCarrierCostMinor: 70_000,
        validUntil: new Date(Date.now() + 86_400_000),
        createdById: opsStaff.userId,
        issuedById: opsStaff.userId,
        issuedAt: new Date(),
      },
    })

    const acceptance = await prisma.quoteAcceptance.create({
      data: {
        quoteRequestId: quote.id,
        quoteVersionId: version.id,
        companyId: companyA.id,
        acceptedById: customer.userId,
        acceptedTotalMinor: 100_000,
        acceptedEstimatedCostMinor: 70_000,
        currency: "USD",
      },
    })

    const booking = await prisma.booking.create({
      data: {
        reference: `BK-R4-${suffix}`,
        quoteRequestId: quote.id,
        quoteAcceptanceId: acceptance.id,
        companyId: companyA.id,
        carrierId: carrier.id,
        status: "confirmed",
        service: "Ocean freight",
        origin: "Lagos, Nigeria",
        destination: "Rotterdam, Netherlands",
        currency: "USD",
        agreedSellingMinor: 100_000,
        estimatedCostMinor: 70_000,
      },
    })

    const cleanShipment = await prisma.shipment.create({
      data: {
        reference: `SS-R4A-${suffix}`,
        bookingId: booking.id,
        companyId: companyA.id,
        carrierId: carrier.id,
        status: "in_transit",
        service: "Ocean freight",
        origin: "Lagos, Nigeria",
        destination: "Rotterdam, Netherlands",
      },
    })

    const cargoInvClean = await prisma.cargoInvoice.create({
      data: {
        reference: `CI-R4A-${suffix}`,
        bookingId: booking.id,
        shipmentId: cleanShipment.id,
        companyId: companyA.id,
        createdById: customer.userId,
        status: "accepted_at_intake",
        declaredCartonCount: 10,
        goodsSummary: "Machinery parts",
        declaredValueMinor: 100_000,
        currency: "USD",
      },
    })

    const initialPolicyRes = await createLossPolicyRoute(
      new Request("http://localhost:3000/api/v1/loss-policies", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finLead.cookie,
        },
        body: JSON.stringify({
          companySharePercent: 20,
          termsSummary: "ShipSwift standard 20% verified net-loss cargo sharing policy.",
        }),
      }),
    )
    expect(initialPolicyRes.status).toBe(201)
    const initialPolicyJson = (await initialPolicyRes.json()) as { data: { id: string } }
    createdPolicyIds.push(initialPolicyJson.data.id)

    await prisma.intakeInspection.create({
      data: {
        shipmentId: cleanShipment.id,
        cargoInvoiceId: cargoInvClean.id,
        inspectorId: opsStaff.userId,
        expectedCartons: 10,
        observedCartons: 10,
        condition: "intact",
        outcome: "accepted_at_intake",
      },
    })

    // 1. Documents lifecycle: EICAR quarantine -> unavailable scanner quarantine -> clean v2 PDF -> download + review + cross-company denial
    const upKey = `doc-up-${suffix}`
    const initRes = await initiateDocumentUploadRoute(
      new Request("http://localhost:3000/api/v1/documents/uploads", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
          "idempotency-key": upKey,
        },
        body: JSON.stringify({
          shipmentId: cleanShipment.id,
          title: "Origin Packing Slip",
          category: "commercial_document",
          fileName: "packing.pdf",
          mimeType: "application/pdf",
          sizeBytes: 68,
        }),
      }),
    )
    expect(initRes.status).toBe(201)
    const initJson = (await initRes.json()) as {
      data: {
        document: { id: string }
        upload: { uploadUrl: string }
        versionId: string
      }
    }

    const disguisedPdfBytes = Buffer.from(
      "%NOT-A-PDF-HEADER-PAYLOAD-REJECTED-BY-CONTENT-SCANNER-IN-QUARANTINE",
      "utf8",
    )
    const uploadToken = initJson.data.upload.uploadUrl.split("/").pop() ?? ""
    const putQuarantinedRes = await transferUploadRoute(
      new Request(initJson.data.upload.uploadUrl, {
        method: "PUT",
        body: disguisedPdfBytes,
      }),
      { params: Promise.resolve({ token: uploadToken }) },
    )
    expect(putQuarantinedRes.status).toBe(200)

    const completeQuarantinedRes = await completeDocumentRoute(
      new Request(`http://localhost:3000/api/v1/documents/${initJson.data.document.id}/complete`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
        },
        body: JSON.stringify({ versionId: initJson.data.versionId }),
      }),
      { params: Promise.resolve({ documentId: initJson.data.document.id }) },
    )
    expect(completeQuarantinedRes.status).toBe(200)
    const completeQuarantinedJson = (await completeQuarantinedRes.json()) as {
      data: { versions: Array<{ scanStatus: string; scanSummary: string | null }> }
    }
    expect(completeQuarantinedJson.data.versions[0]?.scanStatus).toBe("infected")

    // Fail-closed download on infected version
    const blockedDownloadRes = await downloadDocumentRoute(
      new Request(`http://localhost:3000/api/v1/documents/${initJson.data.document.id}/download`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
        },
        body: JSON.stringify({ versionNumber: 1 }),
      }),
      { params: Promise.resolve({ documentId: initJson.data.document.id }) },
    )
    expect(blockedDownloadRes.status).toBe(409)

    // Clean replacement v2 PDF upload + signed download streaming
    const cleanPdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF", "utf8")
    const ver2InitRes = await createDocumentVersionRoute(
      new Request(`http://localhost:3000/api/v1/documents/${initJson.data.document.id}/versions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
        },
        body: JSON.stringify({
          fileName: "packing-clean.pdf",
          mimeType: "application/pdf",
          sizeBytes: cleanPdfBytes.byteLength,
        }),
      }),
      { params: Promise.resolve({ documentId: initJson.data.document.id }) },
    )
    expect(ver2InitRes.status).toBe(201)
    const ver2Json = (await ver2InitRes.json()) as {
      data: { upload: { uploadUrl: string }; versionId: string }
    }
    const ver2Token = ver2Json.data.upload.uploadUrl.split("/").pop() ?? ""
    await transferUploadRoute(
      new Request(ver2Json.data.upload.uploadUrl, { method: "PUT", body: cleanPdfBytes }),
      { params: Promise.resolve({ token: ver2Token }) },
    )

    const completeCleanRes = await completeDocumentRoute(
      new Request(`http://localhost:3000/api/v1/documents/${initJson.data.document.id}/complete`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
        },
        body: JSON.stringify({ versionId: ver2Json.data.versionId }),
      }),
      { params: Promise.resolve({ documentId: initJson.data.document.id }) },
    )
    expect(completeCleanRes.status).toBe(200)
    const cleanDocJson = (await completeCleanRes.json()) as {
      data: {
        versions: Array<{ versionNumber: number; scanStatus: string; storageProvider: string }>
      }
    }
    expect(cleanDocJson.data.versions.find((v) => v.versionNumber === 2)?.scanStatus).toBe("clean")

    const dlRes = await downloadDocumentRoute(
      new Request(`http://localhost:3000/api/v1/documents/${initJson.data.document.id}/download`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
        },
        body: JSON.stringify({ versionNumber: 2 }),
      }),
      { params: Promise.resolve({ documentId: initJson.data.document.id }) },
    )
    expect(dlRes.status).toBe(200)
    const dlJson = (await dlRes.json()) as { data: { download: { downloadUrl: string } } }
    const dlToken = dlJson.data.download.downloadUrl.split("/").pop() ?? ""
    const streamed = await transferDownloadRoute(new Request(dlJson.data.download.downloadUrl), {
      params: Promise.resolve({ token: dlToken }),
    })
    expect(streamed.status).toBe(200)
    expect(Buffer.from(await streamed.arrayBuffer()).toString("utf8")).toContain("%PDF-1.4")

    // Cross-company isolation on document
    const forbiddenDocRes = await getDocumentRoute(
      new Request(`http://localhost:3000/api/v1/documents/${initJson.data.document.id}`, {
        headers: { cookie: otherCustomer.cookie },
      }),
      { params: Promise.resolve({ documentId: initJson.data.document.id }) },
    )
    expect(forbiddenDocRes.status).toBe(403)

    // Finance cannot review documents; only operations can
    const finReviewRes = await reviewDocumentRoute(
      new Request(`http://localhost:3000/api/v1/documents/${initJson.data.document.id}/review`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finLead.cookie,
        },
        body: JSON.stringify({ reviewStatus: "approved", reviewNote: "Unauthorized role" }),
      }),
      { params: Promise.resolve({ documentId: initJson.data.document.id }) },
    )
    expect(finReviewRes.status).toBe(403)

    // Cross-origin CSRF rejection on cookie-authenticated mutation
    const csrfRejectedRes = await reviewDocumentRoute(
      new Request(`http://localhost:3000/api/v1/documents/${initJson.data.document.id}/review`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example",
          cookie: opsStaff.cookie,
        },
        body: JSON.stringify({ reviewStatus: "approved", reviewNote: "Cross-origin test" }),
      }),
      { params: Promise.resolve({ documentId: initJson.data.document.id }) },
    )
    expect(csrfRejectedRes.status).toBe(403)

    // Staff review (operations)
    const reviewRes = await reviewDocumentRoute(
      new Request(`http://localhost:3000/api/v1/documents/${initJson.data.document.id}/review`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: opsStaff.cookie,
        },
        body: JSON.stringify({ reviewStatus: "approved", reviewNote: "Clean commercial docs" }),
      }),
      { params: Promise.resolve({ documentId: initJson.data.document.id }) },
    )
    expect(reviewRes.status).toBe(200)

    // 2. Invoice, carrier cost negative margin, issue snapshot, partial/full settlement & receipt
    const forbiddenInvCreate = await createInvoiceRoute(
      new Request("http://localhost:3000/api/v1/invoices", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
        },
        body: JSON.stringify({
          companyId: companyA.id,
          currency: "USD",
          dueDate: "2027-01-15",
          lines: [
            {
              kind: "customer_charge",
              description: "Freight",
              quantity: 1,
              unitAmountMinor: 100_000,
            },
          ],
        }),
      }),
    )
    expect(forbiddenInvCreate.status).toBe(403)

    const createInvRes = await createInvoiceRoute(
      new Request("http://localhost:3000/api/v1/invoices", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finAssessor.cookie,
          "idempotency-key": `inv-${suffix}`,
        },
        body: JSON.stringify({
          companyId: companyA.id,
          shipmentId: cleanShipment.id,
          currency: "USD",
          dueDate: "2027-01-15",
          estimatedCarrierCostMinor: 70_000,
          lines: [
            {
              kind: "customer_charge",
              description: "Ocean freight",
              quantity: 1,
              unitAmountMinor: 100_000,
            },
            {
              kind: "carrier_cost",
              description: "Base carrier bill",
              quantity: 1,
              unitAmountMinor: 70_000,
            },
          ],
        }),
      }),
    )
    expect(createInvRes.status).toBe(201)
    const invJson = (await createInvRes.json()) as { data: { id: string; invoiceNumber: string } }

    const issueRes = await issueInvoiceRoute(
      new Request(`http://localhost:3000/api/v1/invoices/${invJson.data.id}/issue`, {
        method: "POST",
        headers: { origin: "http://localhost:3000", cookie: finAssessor.cookie },
      }),
      { params: Promise.resolve({ invoiceId: invJson.data.id }) },
    )
    expect(issueRes.status).toBe(200)

    // Issued invoice customer lines immutable
    const editIssuedRes = await patchInvoiceRoute(
      new Request(`http://localhost:3000/api/v1/invoices/${invJson.data.id}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finAssessor.cookie,
        },
        body: JSON.stringify({
          lines: [
            {
              kind: "customer_charge",
              description: "Tampered",
              quantity: 1,
              unitAmountMinor: 50_000,
            },
          ],
        }),
      }),
      { params: Promise.resolve({ invoiceId: invJson.data.id }) },
    )
    expect(editIssuedRes.status).toBe(409)

    // Finance adds carrier cost overrun -> negative gross margin (-20,000), hidden from customer & ops
    const addCostRes = await patchInvoiceRoute(
      new Request(`http://localhost:3000/api/v1/invoices/${invJson.data.id}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finAssessor.cookie,
        },
        body: JSON.stringify({
          addCarrierCostLines: [
            {
              kind: "carrier_cost",
              description: "Port detention overrun",
              quantity: 1,
              unitAmountMinor: 50_000,
            },
          ],
        }),
      }),
      { params: Promise.resolve({ invoiceId: invJson.data.id }) },
    )
    expect(addCostRes.status).toBe(200)
    const finMarginView = (await addCostRes.json()) as {
      data: { marginMinor: number }
    }
    expect(finMarginView.data.marginMinor).toBe(-20_000)

    const custInvView = (await (
      await getInvoiceRoute(
        new Request(`http://localhost:3000/api/v1/invoices/${invJson.data.id}`, {
          headers: { cookie: customer.cookie },
        }),
        { params: Promise.resolve({ invoiceId: invJson.data.id }) },
      )
    ).json()) as { data: { marginMinor?: number; lines: Array<{ kind: string }> } }
    expect(custInvView.data.marginMinor).toBeUndefined()
    expect(custInvView.data.lines.some((l) => l.kind === "carrier_cost")).toBe(false)

    // Partial & full settlement + duplicate ref protection + receipt
    const settleKey = `settle-1-${suffix}`
    const settle1Res = await recordSettlementRoute(
      new Request(`http://localhost:3000/api/v1/invoices/${invJson.data.id}/settlements`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finAssessor.cookie,
          "idempotency-key": settleKey,
        },
        body: JSON.stringify({
          amountMinor: 40_000,
          method: "wire",
          externalReference: `EXT-${suffix}-1`,
          evidenceNotes: "Verified wire advice #101",
        }),
      }),
      { params: Promise.resolve({ invoiceId: invJson.data.id }) },
    )
    expect(settle1Res.status).toBe(201)
    const settle1Json = (await settle1Res.json()) as {
      data: { invoice: { status: string; remainingBalanceMinor: number }; receipt: { id: string } }
    }
    expect(settle1Json.data.invoice.status).toBe("partially_paid")
    expect(settle1Json.data.invoice.remainingBalanceMinor).toBe(60_000)

    // Duplicate externalReference blocked
    const dupExtRes = await recordSettlementRoute(
      new Request(`http://localhost:3000/api/v1/invoices/${invJson.data.id}/settlements`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finAssessor.cookie,
          "idempotency-key": `settle-dup-${suffix}`,
        },
        body: JSON.stringify({
          amountMinor: 10_000,
          method: "wire",
          externalReference: `EXT-${suffix}-1`,
          evidenceNotes: "Duplicate reference check",
        }),
      }),
      { params: Promise.resolve({ invoiceId: invJson.data.id }) },
    )
    expect(dupExtRes.status).toBe(409)

    // Manual settlement rejects online_checkout method
    const onlineMethodRes = await recordSettlementRoute(
      new Request(`http://localhost:3000/api/v1/invoices/${invJson.data.id}/settlements`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finAssessor.cookie,
          "idempotency-key": `settle-bad-method-${suffix}`,
        },
        body: JSON.stringify({
          amountMinor: 10_000,
          method: "online_checkout",
          externalReference: `EXT-${suffix}-BADMETHOD`,
          evidenceNotes: "Reject online_checkout as manual settlement",
        }),
      }),
      { params: Promise.resolve({ invoiceId: invJson.data.id }) },
    )
    expect(onlineMethodRes.status).toBe(422)

    const receiptRes = await getReceiptRoute(
      new Request(`http://localhost:3000/api/v1/receipts/${settle1Json.data.receipt.id}`, {
        headers: { cookie: customer.cookie },
      }),
      { params: Promise.resolve({ receiptId: settle1Json.data.receipt.id }) },
    )
    expect(receiptRes.status).toBe(200)

    // 3. Claims, loss policy enforcement (20% on 1000 = 200), blocked self-approval, unconfigured rejection
    const badPolicyRes = await createLossPolicyRoute(
      new Request("http://localhost:3000/api/v1/loss-policies", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finLead.cookie,
        },
        body: JSON.stringify({ companySharePercent: 0, termsSummary: "Invalid zero share" }),
      }),
    )
    expect(badPolicyRes.status).toBe(422)

    const claimCreateRes = await createClaimRoute(
      new Request("http://localhost:3000/api/v1/claims", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
        },
        body: JSON.stringify({
          shipmentId: cleanShipment.id,
          claimType: "damaged_cargo",
          subject: "Damaged carton at delivery",
          description: "Verified loss on two cartons.",
          claimedLossMinor: 100_000,
          currency: "USD",
        }),
      }),
    )
    expect(claimCreateRes.status).toBe(201)
    const claimJson = (await claimCreateRes.json()) as {
      data: { id: string; intakeEligibility: string }
    }
    expect(claimJson.data.intakeEligibility).toBe("eligible")

    const assessRes = await decideClaimRoute(
      new Request(`http://localhost:3000/api/v1/claims/${claimJson.data.id}/decision`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finAssessor.cookie,
        },
        body: JSON.stringify({
          action: "prepare_assessment",
          claimedLossMinor: 100_000,
          documentedRecoveryMinor: 0,
          assessmentReason: "Verified against origin intake and carrier photo",
        }),
      }),
      { params: Promise.resolve({ claimId: claimJson.data.id }) },
    )
    expect(assessRes.status).toBe(200)
    const assessJson = (await assessRes.json()) as {
      data: { calculatedCompanyShareMinor: number }
    }
    expect(assessJson.data.calculatedCompanyShareMinor).toBe(20_000)

    // Self-approval blocked
    const selfApproveRes = await decideClaimRoute(
      new Request(`http://localhost:3000/api/v1/claims/${claimJson.data.id}/decision`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finAssessor.cookie,
        },
        body: JSON.stringify({ action: "approve", decisionReason: "Self check" }),
      }),
      { params: Promise.resolve({ claimId: claimJson.data.id }) },
    )
    expect(selfApproveRes.status).toBe(409)

    // Second finance lead approves & settles
    const leadApproveRes = await decideClaimRoute(
      new Request(`http://localhost:3000/api/v1/claims/${claimJson.data.id}/decision`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finLead.cookie,
        },
        body: JSON.stringify({ action: "approve", decisionReason: "Independent second signoff" }),
      }),
      { params: Promise.resolve({ claimId: claimJson.data.id }) },
    )
    expect(leadApproveRes.status).toBe(200)

    // Claim settlement requires Idempotency-Key and rejects missing key cleanly
    const settleMissingKeyRes = await decideClaimRoute(
      new Request(`http://localhost:3000/api/v1/claims/${claimJson.data.id}/decision`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finLead.cookie,
        },
        body: JSON.stringify({
          action: "settle",
          settlementReference: `CLM-MISS-${suffix}`,
          settledMinor: 20_000,
        }),
      }),
      { params: Promise.resolve({ claimId: claimJson.data.id }) },
    )
    expect(settleMissingKeyRes.status).toBe(422)

    // Loss-sharing policy accepts 100% and rejects > 100% (then restores 20% for downstream checks)
    const over100Res = await createLossPolicyRoute(
      new Request("http://localhost:3000/api/v1/loss-policies", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finLead.cookie,
        },
        body: JSON.stringify({ companySharePercent: 100.01, termsSummary: "Invalid over 100" }),
      }),
    )
    expect(over100Res.status).toBe(422)

    const exact100Res = await createLossPolicyRoute(
      new Request("http://localhost:3000/api/v1/loss-policies", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finLead.cookie,
        },
        body: JSON.stringify({ companySharePercent: 100, termsSummary: "Full 100% coverage" }),
      }),
    )
    expect(exact100Res.status).toBe(201)

    await createLossPolicyRoute(
      new Request("http://localhost:3000/api/v1/loss-policies", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finLead.cookie,
        },
        body: JSON.stringify({
          companySharePercent: 20,
          termsSummary: "ShipSwift standard 20% verified net-loss cargo sharing policy.",
        }),
      }),
    )

    // Internal claim note hidden from customer
    await addClaimMessageRoute(
      new Request(`http://localhost:3000/api/v1/claims/${claimJson.data.id}/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finLead.cookie,
        },
        body: JSON.stringify({ body: "Confidential reserve note", isInternal: true }),
      }),
      { params: Promise.resolve({ claimId: claimJson.data.id }) },
    )
    const custClaimRes = await getClaimRoute(
      new Request(`http://localhost:3000/api/v1/claims/${claimJson.data.id}`, {
        headers: { cookie: customer.cookie },
      }),
      { params: Promise.resolve({ claimId: claimJson.data.id }) },
    )
    const custClaimJson = (await custClaimRes.json()) as {
      data: { messages: Array<{ isInternal: boolean }> }
    }
    expect(custClaimJson.data.messages.some((m) => m.isInternal)).toBe(false)

    // 4. Support ticket & Invoice dispute
    const ticketRes = await createTicketRoute(
      new Request("http://localhost:3000/api/v1/tickets", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
        },
        body: JSON.stringify({
          shipmentId: cleanShipment.id,
          subject: "Customs clearance query",
          message: "Please confirm HS code status.",
        }),
      }),
    )
    expect(ticketRes.status).toBe(201)
    const ticketJson = (await ticketRes.json()) as { data: { id: string } }

    await addTicketMessageRoute(
      new Request(`http://localhost:3000/api/v1/tickets/${ticketJson.data.id}/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: opsStaff.cookie,
        },
        body: JSON.stringify({ body: "Staff internal escalation", isInternal: true }),
      }),
      { params: Promise.resolve({ ticketId: ticketJson.data.id }) },
    )

    const custTicketRes = await getTicketRoute(
      new Request(`http://localhost:3000/api/v1/tickets/${ticketJson.data.id}`, {
        headers: { cookie: customer.cookie },
      }),
      { params: Promise.resolve({ ticketId: ticketJson.data.id }) },
    )
    const custTicketJson = (await custTicketRes.json()) as {
      data: { messages: Array<{ isInternal: boolean }> }
    }
    expect(custTicketJson.data.messages).toHaveLength(1)

    const disputeRes = await createDisputeRoute(
      new Request("http://localhost:3000/api/v1/invoice-disputes", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
        },
        body: JSON.stringify({
          invoiceId: invJson.data.id,
          questionedAmountMinor: 10_000,
          reason: "Confirm terminal charge line item.",
        }),
      }),
    )
    expect(disputeRes.status).toBe(201)
    const disputeJson = (await disputeRes.json()) as { data: { id: string } }

    const disputeDecisionRes = await decideDisputeRoute(
      new Request(`http://localhost:3000/api/v1/invoice-disputes/${disputeJson.data.id}/decision`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finLead.cookie,
        },
        body: JSON.stringify({
          status: "resolved_upheld",
          decisionNote: "Charge matches signed rate sheet.",
          adjustmentMinor: 0,
        }),
      }),
      { params: Promise.resolve({ disputeId: disputeJson.data.id }) },
    )
    expect(disputeDecisionRes.status).toBe(200)

    // 5. Dashboard R4 summary & worker drain
    const dashRes = await dashboardRoute(
      new Request("http://localhost:3000/api/v1/dashboard", {
        headers: { cookie: customer.cookie },
      }),
    )
    expect(dashRes.status).toBe(200)
    const dashJson = (await dashRes.json()) as {
      data: { documentsAndBilling: { openInvoices: number; openTickets: number } }
    }
    expect(dashJson.data.documentsAndBilling.openInvoices).toBeGreaterThanOrEqual(1)
    expect(dashJson.data.documentsAndBilling.openTickets).toBeGreaterThanOrEqual(1)

    const listInvRes = await listInvoicesRoute(
      new Request("http://localhost:3000/api/v1/invoices", {
        headers: { cookie: customer.cookie },
      }),
    )
    expect(listInvRes.status).toBe(200)

    const worker = createWorkerRuntime()
    await worker.start()
    try {
      await worker.dispatchPending()
      await worker.waitUntilDrained(15_000)
    } finally {
      await worker.stop()
    }
    expect(getPgPool()).not.toBeNull()
  }, 25_000)

  it("prevents duplicate dispute credits, holds unapproved surcharges, enforces historical loss policies, settlement evidence, doc integrity/review gates, and multi-currency >100 dashboard aggregation", async () => {
    const prisma = getPrismaClient()
    const identityRepo = new PrismaIdentityRepository()
    const suffix = Date.now() + 1000
    const password = "Password123!"

    if (previousActivePolicyId === null) {
      const existingActive = await prisma.lossPolicy.findFirst({
        where: { active: true },
        select: { id: true },
      })
      previousActivePolicyId = existingActive?.id ?? null
    }

    const [customer, opsStaff, finAssessor, finLead] = await Promise.all([
      signUpAndEnroll({
        email: `r4-sec-cust-${suffix}@shipswift.example`,
        password,
        name: "R4 Sec Customer",
        staffRole: "none",
        trackedUserIds: userIds,
      }),
      signUpAndEnroll({
        email: `r4-sec-ops-${suffix}@shipswift.example`,
        password,
        name: "R4 Sec Ops",
        staffRole: "operations",
        trackedUserIds: userIds,
      }),
      signUpAndEnroll({
        email: `r4-sec-fin1-${suffix}@shipswift.example`,
        password,
        name: "R4 Sec Fin1",
        staffRole: "finance",
        trackedUserIds: userIds,
      }),
      signUpAndEnroll({
        email: `r4-sec-fin2-${suffix}@shipswift.example`,
        password,
        name: "R4 Sec Fin2",
        staffRole: "finance",
        trackedUserIds: userIds,
      }),
    ])

    const makeCustActor = (uid: string, email: string): ActorSessionContext => ({
      userId: uid,
      email,
      name: "Customer",
      emailVerified: true,
      staffRole: "none",
      twoFactorEnabled: true,
      sessionId: "s",
      sessionTwoFactorVerifiedAt: new Date(),
      deletedAt: null,
      activeCompanyId: null,
      memberships: [],
      staffAssignedCompanyIds: [],
    })

    const company = await createCompanyOnboarding(
      identityRepo,
      makeCustActor(customer.userId, `r4-sec-cust-${suffix}@shipswift.example`),
      {
        name: `R4 Sec Corp ${suffix}`,
        country: "Nigeria",
        defaultService: "Ocean freight",
        requestId: `req-sec-${suffix}`,
      },
    )
    companyIds.push(company.id)

    await prisma.staffAssignment.createMany({
      data: [
        { userId: opsStaff.userId, companyId: company.id },
        { userId: finAssessor.userId, companyId: company.id },
        { userId: finLead.userId, companyId: company.id },
      ],
    })

    const carrier = await prisma.carrier.create({
      data: {
        name: `R4 Sec Carrier ${suffix}`,
        service: "Ocean freight",
        contactEmail: "dispatch@carrier.example",
        status: "active",
      },
    })
    carrierIds.push(carrier.id)

    // Policy vA (10%) published BEFORE origin acceptance
    const p10Res = await createLossPolicyRoute(
      new Request("http://localhost:3000/api/v1/loss-policies", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finLead.cookie,
        },
        body: JSON.stringify({
          companySharePercent: 10,
          termsSummary: "Historical 10% loss-sharing rate at shipment acceptance.",
        }),
      }),
    )
    expect(p10Res.status).toBe(201)
    const p10Json = (await p10Res.json()) as { data: { id: string } }
    createdPolicyIds.push(p10Json.data.id)

    const quote = await prisma.quoteRequest.create({
      data: {
        reference: `QT-SEC-${suffix}`,
        companyId: company.id,
        createdById: customer.userId,
        origin: "Lagos",
        destination: "Rotterdam",
        service: "Ocean freight",
        status: "accepted",
      },
    })
    const version = await prisma.quoteVersion.create({
      data: {
        quoteRequestId: quote.id,
        versionNumber: 1,
        status: "accepted",
        currency: "USD",
        totalAmountMinor: 100_000,
        estimatedCarrierCostMinor: 70_000,
        validUntil: new Date(Date.now() + 86_400_000),
        createdById: opsStaff.userId,
        issuedById: opsStaff.userId,
        issuedAt: new Date(),
      },
    })
    const acceptance = await prisma.quoteAcceptance.create({
      data: {
        quoteRequestId: quote.id,
        quoteVersionId: version.id,
        companyId: company.id,
        acceptedById: customer.userId,
        acceptedTotalMinor: 100_000,
        acceptedEstimatedCostMinor: 70_000,
        currency: "USD",
      },
    })
    const booking = await prisma.booking.create({
      data: {
        reference: `BK-SEC-${suffix}`,
        quoteRequestId: quote.id,
        quoteAcceptanceId: acceptance.id,
        companyId: company.id,
        carrierId: carrier.id,
        status: "confirmed",
        service: "Ocean freight",
        origin: "Lagos",
        destination: "Rotterdam",
        currency: "USD",
        agreedSellingMinor: 100_000,
        estimatedCostMinor: 70_000,
      },
    })
    const shipment = await prisma.shipment.create({
      data: {
        reference: `SS-SEC-${suffix}`,
        bookingId: booking.id,
        companyId: company.id,
        carrierId: carrier.id,
        status: "delivered",
        service: "Ocean freight",
        origin: "Lagos",
        destination: "Rotterdam",
      },
    })
    const cargoInv = await prisma.cargoInvoice.create({
      data: {
        reference: `CI-SEC-${suffix}`,
        bookingId: booking.id,
        shipmentId: shipment.id,
        companyId: company.id,
        createdById: customer.userId,
        status: "accepted_at_intake",
        declaredCartonCount: 10,
        goodsSummary: "Electronics",
        declaredValueMinor: 100_000,
        currency: "USD",
      },
    })
    await prisma.intakeInspection.create({
      data: {
        shipmentId: shipment.id,
        cargoInvoiceId: cargoInv.id,
        inspectorId: opsStaff.userId,
        expectedCartons: 10,
        observedCartons: 10,
        condition: "intact",
        outcome: "accepted_at_intake",
      },
    })

    // Newer 20% policy activated AFTER origin acceptance -> historical claim MUST use 10%
    const p20Res = await createLossPolicyRoute(
      new Request("http://localhost:3000/api/v1/loss-policies", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finLead.cookie,
        },
        body: JSON.stringify({
          companySharePercent: 20,
          termsSummary: "Newer 20% policy published after origin intake.",
        }),
      }),
    )
    expect(p20Res.status).toBe(201)
    const p20Json = (await p20Res.json()) as { data: { id: string } }
    createdPolicyIds.push(p20Json.data.id)

    // A second declaration accepted after the rate change must not reprice the original load.
    await prisma.cargoInvoice.create({
      data: {
        reference: `CI-LATER-${suffix}`,
        bookingId: booking.id,
        shipmentId: shipment.id,
        companyId: company.id,
        createdById: customer.userId,
        status: "accepted_at_intake",
        declaredCartonCount: 6,
        goodsSummary: "Separate declaration",
        declaredValueMinor: 60_000,
        currency: "USD",
        intakeInspection: {
          create: {
            shipmentId: shipment.id,
            inspectorId: opsStaff.userId,
            expectedCartons: 6,
            observedCartons: 6,
            condition: "intact",
            outcome: "accepted_at_intake",
          },
        },
      },
    })

    const histClaimRes = await createClaimRoute(
      new Request("http://localhost:3000/api/v1/claims", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
        },
        body: JSON.stringify({
          shipmentId: shipment.id,
          claimType: "damaged_cargo",
          subject: "Historical policy claim",
          description: "Damage verified after delivery.",
          claimedLossMinor: 100_000,
          currency: "USD",
        }),
      }),
    )
    expect(histClaimRes.status).toBe(201)
    const histClaimJson = (await histClaimRes.json()) as { data: { id: string } }

    const histAssessRes = await decideClaimRoute(
      new Request(`http://localhost:3000/api/v1/claims/${histClaimJson.data.id}/decision`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finAssessor.cookie,
        },
        body: JSON.stringify({
          action: "prepare_assessment",
          claimedLossMinor: 100_000,
          documentedRecoveryMinor: 0,
          assessmentReason: "Applies 10% historical rate active at acceptance",
        }),
      }),
      { params: Promise.resolve({ claimId: histClaimJson.data.id }) },
    )
    expect(histAssessRes.status).toBe(200)
    const histAssessJson = (await histAssessRes.json()) as {
      data: { policyPercentage: number; calculatedCompanyShareMinor: number }
    }
    expect(histAssessJson.data.policyPercentage).toBe(10)
    expect(histAssessJson.data.calculatedCompanyShareMinor).toBe(10_000)

    // Non-cargo claim rejected for cargo loss sharing
    const delayClaimRes = await createClaimRoute(
      new Request("http://localhost:3000/api/v1/claims", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
        },
        body: JSON.stringify({
          shipmentId: shipment.id,
          claimType: "delivery_delay",
          subject: "Schedule delay inquiry",
          description: "Container arrived 2 days late.",
          claimedLossMinor: 50_000,
          currency: "USD",
        }),
      }),
    )
    expect(delayClaimRes.status).toBe(201)
    const delayClaimJson = (await delayClaimRes.json()) as { data: { id: string } }
    const delayAssessRes = await decideClaimRoute(
      new Request(`http://localhost:3000/api/v1/claims/${delayClaimJson.data.id}/decision`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finAssessor.cookie,
        },
        body: JSON.stringify({
          action: "prepare_assessment",
          claimedLossMinor: 50_000,
          documentedRecoveryMinor: 0,
          assessmentReason: "Delay claims are excluded from cargo loss share",
        }),
      }),
      { params: Promise.resolve({ claimId: delayClaimJson.data.id }) },
    )
    expect(delayAssessRes.status).toBe(409)

    // Identical claim retry with same Idempotency-Key returns 200 with identical claim ID (no requestId hash drift)
    const idempClaimPayload = JSON.stringify({
      shipmentId: shipment.id,
      claimType: "damaged_cargo",
      subject: "Idempotent claim retry",
      description: "Verifying claim submission retry returns original claim.",
      claimedLossMinor: 25_000,
      currency: "USD",
    })
    const claimIdempKey = `claim-idemp-${suffix}`
    const firstIdempClaimRes = await createClaimRoute(
      new Request("http://localhost:3000/api/v1/claims", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
          "idempotency-key": claimIdempKey,
        },
        body: idempClaimPayload,
      }),
    )
    expect(firstIdempClaimRes.status).toBe(201)
    const firstIdempClaimJson = (await firstIdempClaimRes.json()) as { data: { id: string } }

    const retryIdempClaimRes = await createClaimRoute(
      new Request("http://localhost:3000/api/v1/claims", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
          "idempotency-key": claimIdempKey,
        },
        body: idempClaimPayload,
      }),
    )
    expect(retryIdempClaimRes.status).toBe(200)
    const retryIdempClaimJson = (await retryIdempClaimRes.json()) as { data: { id: string } }
    expect(retryIdempClaimJson.data.id).toBe(firstIdempClaimJson.data.id)

    // 1. Invoice: settlement without evidence blocked (422); surcharge awaits customer approval; dispute locks credit & prevents double-credit
    const invCreateRes = await createInvoiceRoute(
      new Request("http://localhost:3000/api/v1/invoices", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finAssessor.cookie,
          "idempotency-key": `sec-inv-${suffix}`,
        },
        body: JSON.stringify({
          companyId: company.id,
          shipmentId: shipment.id,
          currency: "USD",
          dueDate: "2027-02-01",
          lines: [
            {
              kind: "customer_charge",
              description: "Freight charge",
              quantity: 1,
              unitAmountMinor: 100_000,
            },
          ],
        }),
      }),
    )
    expect(invCreateRes.status).toBe(201)
    const invJson = (await invCreateRes.json()) as { data: { id: string } }
    await issueInvoiceRoute(
      new Request(`http://localhost:3000/api/v1/invoices/${invJson.data.id}/issue`, {
        method: "POST",
        headers: { origin: "http://localhost:3000", cookie: finAssessor.cookie },
      }),
      { params: Promise.resolve({ invoiceId: invJson.data.id }) },
    )

    const noEvidenceSettleRes = await recordSettlementRoute(
      new Request(`http://localhost:3000/api/v1/invoices/${invJson.data.id}/settlements`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finAssessor.cookie,
          "idempotency-key": `no-ev-${suffix}`,
        },
        body: JSON.stringify({
          amountMinor: 10_000,
          method: "wire",
          externalReference: `NO-EV-${suffix}`,
        }),
      }),
      { params: Promise.resolve({ invoiceId: invJson.data.id }) },
    )
    expect(noEvidenceSettleRes.status).toBe(422)

    // Finance proposes & approves surcharge -> customer total stays 100_000 until customer approves
    const proposeAdjRes = await patchInvoiceRoute(
      new Request(`http://localhost:3000/api/v1/invoices/${invJson.data.id}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finAssessor.cookie,
        },
        body: JSON.stringify({
          proposeAdjustmentLine: {
            kind: "surcharge",
            description: "Port storage surcharge",
            quantity: 1,
            unitAmountMinor: 15_000,
          },
        }),
      }),
      { params: Promise.resolve({ invoiceId: invJson.data.id }) },
    )
    expect(proposeAdjRes.status).toBe(200)
    const proposedInv = (await proposeAdjRes.json()) as {
      data: { lines: Array<{ id: string; kind: string }> }
    }
    const surchargeLine = proposedInv.data.lines.find((l) => l.kind === "surcharge")!

    const finApproveAdjRes = await patchInvoiceRoute(
      new Request(`http://localhost:3000/api/v1/invoices/${invJson.data.id}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finLead.cookie,
        },
        body: JSON.stringify({ approveAdjustmentLineId: surchargeLine.id }),
      }),
      { params: Promise.resolve({ invoiceId: invJson.data.id }) },
    )
    expect(finApproveAdjRes.status).toBe(200)
    const beforeCustomerApprove = (await finApproveAdjRes.json()) as {
      data: { totalMinor: number; customerApprovalRequired: boolean }
    }
    expect(beforeCustomerApprove.data.customerApprovalRequired).toBe(true)
    expect(beforeCustomerApprove.data.totalMinor).toBe(100_000)

    const custApproveAdjRes = await patchInvoiceRoute(
      new Request(`http://localhost:3000/api/v1/invoices/${invJson.data.id}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
        },
        body: JSON.stringify({ customerApproveAdjustment: true }),
      }),
      { params: Promise.resolve({ invoiceId: invJson.data.id }) },
    )
    expect(custApproveAdjRes.status).toBe(200)
    const afterCustomerApprove = (await custApproveAdjRes.json()) as {
      data: { totalMinor: number; customerApprovalRequired: boolean }
    }
    expect(afterCustomerApprove.data.customerApprovalRequired).toBe(false)
    expect(afterCustomerApprove.data.totalMinor).toBe(115_000)

    // Proposing & finance-approving a SECOND surcharge requires a SECOND customer approval before totalMinor increases
    const proposeAdj2Res = await patchInvoiceRoute(
      new Request(`http://localhost:3000/api/v1/invoices/${invJson.data.id}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finAssessor.cookie,
        },
        body: JSON.stringify({
          proposeAdjustmentLine: {
            kind: "surcharge",
            description: "Customs inspection surcharge",
            quantity: 1,
            unitAmountMinor: 10_000,
          },
        }),
      }),
      { params: Promise.resolve({ invoiceId: invJson.data.id }) },
    )
    expect(proposeAdj2Res.status).toBe(200)
    const proposedInv2 = (await proposeAdj2Res.json()) as {
      data: { lines: Array<{ id: string; kind: string; isApproved: boolean }> }
    }
    const surcharge2Line = proposedInv2.data.lines.find(
      (l) => l.kind === "surcharge" && !l.isApproved,
    )!

    const finApproveAdj2Res = await patchInvoiceRoute(
      new Request(`http://localhost:3000/api/v1/invoices/${invJson.data.id}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finLead.cookie,
        },
        body: JSON.stringify({ approveAdjustmentLineId: surcharge2Line.id }),
      }),
      { params: Promise.resolve({ invoiceId: invJson.data.id }) },
    )
    expect(finApproveAdj2Res.status).toBe(200)
    const beforeCustomerApprove2 = (await finApproveAdj2Res.json()) as {
      data: { totalMinor: number; customerApprovalRequired: boolean }
    }
    expect(beforeCustomerApprove2.data.customerApprovalRequired).toBe(true)
    expect(beforeCustomerApprove2.data.totalMinor).toBe(115_000)

    const custApproveAdj2Res = await patchInvoiceRoute(
      new Request(`http://localhost:3000/api/v1/invoices/${invJson.data.id}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
        },
        body: JSON.stringify({ customerApproveAdjustment: true }),
      }),
      { params: Promise.resolve({ invoiceId: invJson.data.id }) },
    )
    expect(custApproveAdj2Res.status).toBe(200)
    const afterCustomerApprove2 = (await custApproveAdj2Res.json()) as {
      data: { totalMinor: number; customerApprovalRequired: boolean }
    }
    expect(afterCustomerApprove2.data.customerApprovalRequired).toBe(false)
    expect(afterCustomerApprove2.data.totalMinor).toBe(125_000)

    // Dispute: prepare 2,000 -> reject mutation to 3,000 on approve -> approve 2,000 once -> reject repeat approval
    const dispRes = await createDisputeRoute(
      new Request("http://localhost:3000/api/v1/invoice-disputes", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
        },
        body: JSON.stringify({
          invoiceId: invJson.data.id,
          questionedAmountMinor: 5_000,
          reason: "Overbilled port gate charge.",
        }),
      }),
    )
    expect(dispRes.status).toBe(201)
    const dispJson = (await dispRes.json()) as { data: { id: string } }

    const prepDispRes = await decideDisputeRoute(
      new Request(`http://localhost:3000/api/v1/invoice-disputes/${dispJson.data.id}/decision`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finAssessor.cookie,
        },
        body: JSON.stringify({
          status: "resolved_adjusted",
          decisionNote: "Prepared 20 USD credit.",
          adjustmentMinor: 2_000,
          approveAdjustment: false,
        }),
      }),
      { params: Promise.resolve({ disputeId: dispJson.data.id }) },
    )
    expect(prepDispRes.status).toBe(200)

    const tamperedDispApprove = await decideDisputeRoute(
      new Request(`http://localhost:3000/api/v1/invoice-disputes/${dispJson.data.id}/decision`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finLead.cookie,
        },
        body: JSON.stringify({
          status: "resolved_adjusted",
          decisionNote: "Attempt to alter credit amount",
          adjustmentMinor: 3_000,
          approveAdjustment: true,
        }),
      }),
      { params: Promise.resolve({ disputeId: dispJson.data.id }) },
    )
    expect(tamperedDispApprove.status).toBe(409)

    const okDispApprove = await decideDisputeRoute(
      new Request(`http://localhost:3000/api/v1/invoice-disputes/${dispJson.data.id}/decision`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finLead.cookie,
        },
        body: JSON.stringify({
          status: "resolved_adjusted",
          decisionNote: "Approved 20 USD credit.",
          approveAdjustment: true,
        }),
      }),
      { params: Promise.resolve({ disputeId: dispJson.data.id }) },
    )
    expect(okDispApprove.status).toBe(200)

    // Repeat approval MUST fail with 409 and NOT double-credit
    const repeatDispApprove = await decideDisputeRoute(
      new Request(`http://localhost:3000/api/v1/invoice-disputes/${dispJson.data.id}/decision`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: finLead.cookie,
        },
        body: JSON.stringify({
          status: "resolved_adjusted",
          decisionNote: "Duplicate click",
          approveAdjustment: true,
        }),
      }),
      { params: Promise.resolve({ disputeId: dispJson.data.id }) },
    )
    expect(repeatDispApprove.status).toBe(409)

    const invAfterDispRes = await getInvoiceRoute(
      new Request(`http://localhost:3000/api/v1/invoices/${invJson.data.id}`, {
        headers: { cookie: customer.cookie },
      }),
      { params: Promise.resolve({ invoiceId: invJson.data.id }) },
    )
    const invAfterDispJson = (await invAfterDispRes.json()) as { data: { creditedMinor: number } }
    expect(invAfterDispJson.data.creditedMinor).toBe(2_000)

    // Concurrent approvals of TWO separate disputes on the same invoice MUST preserve sum of all credits
    const [disp2Res, disp3Res] = await Promise.all([
      createDisputeRoute(
        new Request("http://localhost:3000/api/v1/invoice-disputes", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: customer.cookie,
          },
          body: JSON.stringify({
            invoiceId: invJson.data.id,
            questionedAmountMinor: 4_000,
            reason: "Concurrent dispute 1",
          }),
        }),
      ),
      createDisputeRoute(
        new Request("http://localhost:3000/api/v1/invoice-disputes", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: customer.cookie,
          },
          body: JSON.stringify({
            invoiceId: invJson.data.id,
            questionedAmountMinor: 5_000,
            reason: "Concurrent dispute 2",
          }),
        }),
      ),
    ])
    expect(disp2Res.status).toBe(201)
    expect(disp3Res.status).toBe(201)
    const disp2Id = ((await disp2Res.json()) as { data: { id: string } }).data.id
    const disp3Id = ((await disp3Res.json()) as { data: { id: string } }).data.id

    await Promise.all([
      decideDisputeRoute(
        new Request(`http://localhost:3000/api/v1/invoice-disputes/${disp2Id}/decision`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: finAssessor.cookie,
          },
          body: JSON.stringify({
            status: "resolved_adjusted",
            decisionNote: "Prepare 40 USD credit.",
            adjustmentMinor: 4_000,
            approveAdjustment: false,
          }),
        }),
        { params: Promise.resolve({ disputeId: disp2Id }) },
      ),
      decideDisputeRoute(
        new Request(`http://localhost:3000/api/v1/invoice-disputes/${disp3Id}/decision`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: finAssessor.cookie,
          },
          body: JSON.stringify({
            status: "resolved_adjusted",
            decisionNote: "Prepare 50 USD credit.",
            adjustmentMinor: 5_000,
            approveAdjustment: false,
          }),
        }),
        { params: Promise.resolve({ disputeId: disp3Id }) },
      ),
    ])

    const [concApprove1, concApprove2] = await Promise.all([
      decideDisputeRoute(
        new Request(`http://localhost:3000/api/v1/invoice-disputes/${disp2Id}/decision`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: finLead.cookie,
          },
          body: JSON.stringify({
            status: "resolved_adjusted",
            decisionNote: "Approve 40 USD credit.",
            approveAdjustment: true,
          }),
        }),
        { params: Promise.resolve({ disputeId: disp2Id }) },
      ),
      decideDisputeRoute(
        new Request(`http://localhost:3000/api/v1/invoice-disputes/${disp3Id}/decision`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: finLead.cookie,
          },
          body: JSON.stringify({
            status: "resolved_adjusted",
            decisionNote: "Approve 50 USD credit.",
            approveAdjustment: true,
          }),
        }),
        { params: Promise.resolve({ disputeId: disp3Id }) },
      ),
    ])
    expect(concApprove1.status).toBe(200)
    expect(concApprove2.status).toBe(200)

    const invAfterConcDispRes = await getInvoiceRoute(
      new Request(`http://localhost:3000/api/v1/invoices/${invJson.data.id}`, {
        headers: { cookie: customer.cookie },
      }),
      { params: Promise.resolve({ invoiceId: invJson.data.id }) },
    )
    const invAfterConcDispJson = (await invAfterConcDispRes.json()) as {
      data: { creditedMinor: number }
    }
    expect(invAfterConcDispJson.data.creditedMinor).toBe(11_000)

    // 2. Document integrity & review scan gate: EICAR blocked from approval, post-scan tampering blocked at download, overwrite blocked
    const upBadRes = await initiateDocumentUploadRoute(
      new Request("http://localhost:3000/api/v1/documents/uploads", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
          "idempotency-key": `sec-doc-bad-${suffix}`,
        },
        body: JSON.stringify({
          companyId: company.id,
          shipmentId: shipment.id,
          title: "Infected Doc",
          category: "cargo_document",
          fileName: "bad.pdf",
          mimeType: "application/pdf",
          sizeBytes: 128,
        }),
      }),
    )
    const upBadJson = (await upBadRes.json()) as {
      data: { document: { id: string }; upload: { uploadUrl: string }; versionId: string }
    }
    const badTok = upBadJson.data.upload.uploadUrl.split("/").pop() ?? ""
    await transferUploadRoute(
      new Request(upBadJson.data.upload.uploadUrl, {
        method: "PUT",
        body: Buffer.from("MZ-fake-executable-content", "utf8"),
      }),
      { params: Promise.resolve({ token: badTok }) },
    )
    await completeDocumentRoute(
      new Request(`http://localhost:3000/api/v1/documents/${upBadJson.data.document.id}/complete`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
        },
        body: JSON.stringify({ versionId: upBadJson.data.versionId }),
      }),
      { params: Promise.resolve({ documentId: upBadJson.data.document.id }) },
    )
    const approveInfectedRes = await reviewDocumentRoute(
      new Request(`http://localhost:3000/api/v1/documents/${upBadJson.data.document.id}/review`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: opsStaff.cookie,
        },
        body: JSON.stringify({ reviewStatus: "approved", reviewNote: "Attempt approve infected" }),
      }),
      { params: Promise.resolve({ documentId: upBadJson.data.document.id }) },
    )
    expect(approveInfectedRes.status).toBe(409)

    // Clean upload, overwrite rejected (409), post-scan disk tamper rejected on download (409)
    const cleanPdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n", "utf8")
    const upGoodRes = await initiateDocumentUploadRoute(
      new Request("http://localhost:3000/api/v1/documents/uploads", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: customer.cookie,
          "idempotency-key": `sec-doc-good-${suffix}`,
        },
        body: JSON.stringify({
          companyId: company.id,
          shipmentId: shipment.id,
          title: "Tamper Test Doc",
          category: "cargo_document",
          fileName: "clean.pdf",
          mimeType: "application/pdf",
          sizeBytes: cleanPdf.byteLength,
        }),
      }),
    )
    const upGoodJson = (await upGoodRes.json()) as {
      data: { document: { id: string }; upload: { uploadUrl: string }; versionId: string }
    }
    const goodTok = upGoodJson.data.upload.uploadUrl.split("/").pop() ?? ""
    const firstPut = await transferUploadRoute(
      new Request(upGoodJson.data.upload.uploadUrl, { method: "PUT", body: cleanPdf }),
      { params: Promise.resolve({ token: goodTok }) },
    )
    expect(firstPut.status).toBe(200)

    const overwritePut = await transferUploadRoute(
      new Request(upGoodJson.data.upload.uploadUrl, { method: "PUT", body: cleanPdf }),
      { params: Promise.resolve({ token: goodTok }) },
    )
    expect(overwritePut.status).toBe(409)

    await completeDocumentRoute(
      new Request(
        `http://localhost:3000/api/v1/documents/${upGoodJson.data.document.id}/complete`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: customer.cookie,
          },
          body: JSON.stringify({ versionId: upGoodJson.data.versionId }),
        },
      ),
      { params: Promise.resolve({ documentId: upGoodJson.data.document.id }) },
    )

    const verRow = await prisma.documentVersion.findUniqueOrThrow({
      where: { id: upGoodJson.data.versionId },
    })
    const localStorageRoot =
      getServerEnv().LOCAL_STORAGE_DIR ??
      path.resolve(process.cwd(), ".data", "shipswift-private-objects")
    const localObjPath = path.resolve(localStorageRoot, verRow.bucket, verRow.objectKey)
    await writeFile(localObjPath, Buffer.from("%PDF-1.4\nTAMPERED\n", "utf8"))
    const tamperedDownloadRes = await downloadDocumentRoute(
      new Request(
        `http://localhost:3000/api/v1/documents/${upGoodJson.data.document.id}/download`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: customer.cookie,
          },
          body: JSON.stringify({ versionNumber: 1 }),
        },
      ),
      { params: Promise.resolve({ documentId: upGoodJson.data.document.id }) },
    )
    expect(tamperedDownloadRes.status).toBe(409)

    // 3. Multi-currency dashboard aggregation across >100 invoices
    const bulkInvoices = Array.from({ length: 102 }, (_, idx) => ({
      invoiceNumber: `INV-BULK-${suffix}-${idx}`,
      companyId: company.id,
      currency: idx === 101 ? "JPY" : "USD",
      status: "issued" as const,
      totalMinor: idx === 101 ? 50_000 : 1_000,
      dueDate: new Date("2027-03-01"),
      createdById: finAssessor.userId,
      issuedById: finAssessor.userId,
      issuedAt: new Date(),
    }))
    await prisma.invoice.createMany({ data: bulkInvoices })

    const multiDashRes = await dashboardRoute(
      new Request("http://localhost:3000/api/v1/dashboard", {
        headers: { cookie: customer.cookie },
      }),
    )
    expect(multiDashRes.status).toBe(200)
    const multiDashJson = (await multiDashRes.json()) as {
      data: {
        documentsAndBilling: {
          openInvoices: number
          outstandingByCurrency: Array<{
            currency: string
            outstandingMinor: number
            invoiceCount: number
          }>
        }
      }
    }
    expect(multiDashJson.data.documentsAndBilling.openInvoices).toBe(103)
    const usdTotal = multiDashJson.data.documentsAndBilling.outstandingByCurrency.find(
      (c) => c.currency === "USD",
    )
    const jpyTotal = multiDashJson.data.documentsAndBilling.outstandingByCurrency.find(
      (c) => c.currency === "JPY",
    )
    // 101 bulk USD invoices * 1_000 (101_000) + main invoice (125_000 total - 11_000 credit = 114_000) = 215_000
    expect(usdTotal?.outstandingMinor).toBe(215_000)
    expect(jpyTotal?.outstandingMinor).toBe(50_000)
  }, 30_000)
})
