import { createHmac, randomUUID } from "node:crypto"

import { afterAll, describe, expect, it } from "vitest"

import {
  DELETE as deleteAddressRoute,
  PATCH as patchAddressRoute,
} from "@/app/api/v1/addresses/[addressId]/route"
import { GET as listAddressesRoute, POST as createAddressRoute } from "@/app/api/v1/addresses/route"
import { POST as decideBookingChangeRoute } from "@/app/api/v1/booking-requests/[requestId]/decision/route"
import { POST as requestCancellationRoute } from "@/app/api/v1/bookings/[bookingId]/cancellations/route"
import { POST as confirmBookingRoute } from "@/app/api/v1/bookings/[bookingId]/confirm/route"
import { POST as rejectBookingRoute } from "@/app/api/v1/bookings/[bookingId]/reject/route"
import {
  GET as getBookingRoute,
  PATCH as patchBookingRoute,
} from "@/app/api/v1/bookings/[bookingId]/route"
import { POST as createCarrierRoute } from "@/app/api/v1/carriers/route"
import { PATCH as updateExceptionRoute } from "@/app/api/v1/exceptions/[exceptionId]/route"
import {
  GET as listExceptionsRoute,
  POST as createExceptionRoute,
} from "@/app/api/v1/exceptions/route"
import { POST as markNotificationsReadRoute } from "@/app/api/v1/notifications/read/route"
import { GET as listNotificationsRoute } from "@/app/api/v1/notifications/route"
import { POST as createPickupRoute } from "@/app/api/v1/pickups/route"
import { POST as publicTrackingRoute } from "@/app/api/v1/public/tracking/lookup/route"
import { POST as acceptQuoteRoute } from "@/app/api/v1/quotes/[quoteId]/accept/route"
import { POST as issueQuoteVersionRoute } from "@/app/api/v1/quotes/[quoteId]/versions/[versionId]/issue/route"
import { POST as createQuoteVersionRoute } from "@/app/api/v1/quotes/[quoteId]/versions/route"
import { POST as createQuoteRoute } from "@/app/api/v1/quotes/route"
import { PATCH as updateShipmentAssignmentRoute } from "@/app/api/v1/shipments/[shipmentId]/assignment/route"
import { POST as createCargoInvoiceRoute } from "@/app/api/v1/shipments/[shipmentId]/cargo-invoices/route"
import { POST as recordDeliveryRoute } from "@/app/api/v1/shipments/[shipmentId]/delivery/route"
import { POST as recordShipmentEventRoute } from "@/app/api/v1/shipments/[shipmentId]/events/route"
import { POST as recordIntakeInspectionRoute } from "@/app/api/v1/shipments/[shipmentId]/intake-inspection/route"
import { GET as getShipmentRoute } from "@/app/api/v1/shipments/[shipmentId]/route"
import { getAuth } from "@/server/auth/config"
import { createWorkerRuntime } from "@/server/composition/worker"
import { closePgPool, getPgPool } from "@/server/infrastructure/db"
import { disconnectPrismaClient, getPrismaClient } from "@/server/infrastructure/prisma"
import { buildOperationsReportCsv } from "@/server/modules/admin/domain/admin"
import { processCarrierWebhook } from "@/server/modules/admin/infrastructure/carrier-webhook-worker"
import { PrismaAdminRepository } from "@/server/modules/admin/infrastructure/prisma-admin-repository"
import { detectOverdueCarrierConfirmationsPg } from "@/server/modules/fulfilment/infrastructure/pg-overdue-sweep"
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

function makeOnboardingActor(input: {
  readonly userId: string
  readonly email: string
  readonly name: string
}): ActorSessionContext {
  return {
    userId: input.userId,
    email: input.email,
    name: input.name,
    emailVerified: true,
    twoFactorEnabled: false,
    staffRole: "none",
    sessionId: `sess-${input.userId}`,
    sessionTwoFactorVerifiedAt: null,
    deletedAt: null,
    memberships: [],
    staffAssignedCompanyIds: [],
    activeCompanyId: null,
  }
}

async function createVerifiedUserWithCompany(input: {
  readonly email: string
  readonly name: string
  readonly companyName: string
}) {
  const auth = getAuth()
  const prisma = getPrismaClient()
  const password = "R3-Test-Password-123!"
  const signup = await auth.api.signUpEmail({
    body: { email: input.email, password, name: input.name },
  })
  await prisma.user.update({ where: { id: signup.user.id }, data: { emailVerified: true } })

  const company = await createCompanyOnboarding(
    new PrismaIdentityRepository(),
    makeOnboardingActor({ userId: signup.user.id, email: input.email, name: input.name }),
    {
      name: input.companyName,
      country: "Nigeria",
      defaultService: "Ocean freight",
      requestId: crypto.randomUUID(),
    },
  )

  const signInRes = await auth.handler(
    new Request("http://localhost:3000/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify({ email: input.email, password }),
    }),
  )
  const cookie = extractCookieHeader(signInRes.headers)
  return { userId: signup.user.id, companyId: company.id, cookie }
}

async function createAssuredStaffUser(input: {
  readonly email: string
  readonly name: string
  readonly assignedCompanyIds: readonly string[]
}) {
  const auth = getAuth()
  const prisma = getPrismaClient()
  const password = "R3-Staff-Password-123!"
  const signup = await auth.api.signUpEmail({
    body: { email: input.email, password, name: input.name },
  })
  await prisma.user.update({
    where: { id: signup.user.id },
    data: { emailVerified: true, staffRole: "operations" },
  })
  if (input.assignedCompanyIds.length > 0) {
    await prisma.staffAssignment.createMany({
      data: input.assignedCompanyIds.map((companyId) => ({
        userId: signup.user.id,
        companyId,
      })),
    })
  }

  const signIn1 = await auth.handler(
    new Request("http://localhost:3000/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify({ email: input.email, password }),
    }),
  )
  let cookie = extractCookieHeader(signIn1.headers)
  const enableRes = await auth.handler(
    new Request("http://localhost:3000/api/auth/two-factor/enable", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000", cookie },
      body: JSON.stringify({ password }),
    }),
  )
  const enableJson = (await enableRes.json()) as { totpURI: string }
  const code = generateTotpFromUri(enableJson.totpURI)
  const verifyRes = await auth.handler(
    new Request("http://localhost:3000/api/auth/two-factor/verify-totp", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000", cookie },
      body: JSON.stringify({ code }),
    }),
  )
  const nextCookie = extractCookieHeader(verifyRes.headers)
  if (nextCookie) cookie = nextCookie

  // Set session twoFactorVerifiedAt directly for deterministic session assurance
  await prisma.session.updateMany({
    where: { userId: signup.user.id },
    data: { twoFactorVerifiedAt: new Date() },
  })

  return { userId: signup.user.id, cookie }
}

async function createAcceptedBooking(input: {
  readonly customerCookie: string
  readonly staffCookie: string
  readonly companyId: string
  readonly origin?: string
  readonly destination?: string
}) {
  const quoteRes = await createQuoteRoute(
    new Request("http://localhost:3000/api/v1/quotes", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        cookie: input.customerCookie,
        "idempotency-key": `r3-q-${crypto.randomUUID()}`,
      },
      body: JSON.stringify({
        companyId: input.companyId,
        origin: input.origin ?? "Lagos, Nigeria",
        destination: input.destination ?? "Rotterdam, Netherlands",
        service: "Ocean freight",
        submitImmediately: true,
        cargo: {
          goodsDescription: "Industrial equipment",
          packageCount: 10,
          grossWeightKg: 420,
          lengthCm: 100,
          widthCm: 80,
          heightCm: 90,
        },
      }),
    }),
  )
  const quoteJson = (await quoteRes.json()) as { data: { id: string } }
  const quoteId = quoteJson.data.id

  const verRes = await createQuoteVersionRoute(
    new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/versions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        cookie: input.staffCookie,
      },
      body: JSON.stringify({
        currency: "USD",
        validUntil: new Date(Date.now() + 7 * 86400_000).toISOString(),
        chargeLines: [
          {
            label: "Freight",
            category: "freight",
            amountMinor: 150_000,
            estimatedCostMinor: 100_000,
          },
        ],
      }),
    }),
    { params: Promise.resolve({ quoteId }) },
  )
  const verJson = (await verRes.json()) as { data: { id: string } }
  const versionId = verJson.data.id

  await issueQuoteVersionRoute(
    new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/versions/${versionId}/issue`, {
      method: "POST",
      headers: { origin: "http://localhost:3000", cookie: input.staffCookie },
    }),
    { params: Promise.resolve({ quoteId, versionId }) },
  )

  const acceptRes = await acceptQuoteRoute(
    new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/accept`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        cookie: input.customerCookie,
        "idempotency-key": `r3-acc-${crypto.randomUUID()}`,
      },
      body: JSON.stringify({ versionId }),
    }),
    { params: Promise.resolve({ quoteId }) },
  )
  const acceptJson = (await acceptRes.json()) as { data: { bookingId: string } }
  return { quoteId, bookingId: acceptJson.data.bookingId }
}

async function cleanupR3Fixtures(input: {
  readonly companyIds: readonly string[]
  readonly userIds: readonly string[]
  readonly carrierIds: readonly string[]
}) {
  const prisma = getPrismaClient()
  const companyIds = [...input.companyIds]
  const userIds = [...input.userIds]
  const carrierIds = [...input.carrierIds]

  if (companyIds.length > 0) {
    const [bookings, shipments, quotes, changeRequests, exceptions] = await Promise.all([
      prisma.booking.findMany({ where: { companyId: { in: companyIds } }, select: { id: true } }),
      prisma.shipment.findMany({ where: { companyId: { in: companyIds } }, select: { id: true } }),
      prisma.quoteRequest.findMany({
        where: { companyId: { in: companyIds } },
        select: { id: true },
      }),
      prisma.bookingChangeRequest.findMany({
        where: { companyId: { in: companyIds } },
        select: { id: true },
      }),
      prisma.exceptionItem.findMany({
        where: { companyId: { in: companyIds } },
        select: { id: true },
      }),
    ])
    const aggregateIds = [
      ...bookings.map((r) => r.id),
      ...shipments.map((r) => r.id),
      ...quotes.map((r) => r.id),
      ...changeRequests.map((r) => r.id),
      ...exceptions.map((r) => r.id),
    ]
    if (aggregateIds.length > 0) {
      await prisma.outboxEvent.deleteMany({
        where: { aggregateId: { in: aggregateIds } },
      })
    }

    await prisma.claim.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.auditEvent.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.exceptionItem.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.notification.deleteMany({
      where: {
        OR: [{ companyId: { in: companyIds } }, { userId: { in: userIds } }],
      },
    })
    await prisma.bookingChangeRequest.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.address.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.shipment.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.booking.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.quoteAcceptance.deleteMany({ where: { companyId: { in: companyIds } } })
    await prisma.quoteRequest.deleteMany({ where: { companyId: { in: companyIds } } })
  } else if (userIds.length > 0) {
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } })
  }

  if (carrierIds.length > 0) {
    await prisma.carrier.deleteMany({ where: { id: { in: carrierIds } } })
  }
  if (companyIds.length > 0) {
    await prisma.company.deleteMany({ where: { id: { in: companyIds } } })
  }
  if (userIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  }
}

afterAll(async () => {
  await disconnectPrismaClient()
  await closePgPool()
})

describe("R3 fulfilment integration flows", () => {
  it("enforces 1:1 booking confirmation, repeated confirmation idempotency, and booking rejection", async () => {
    const prisma = getPrismaClient()
    const unique = Date.now()
    const userIds: string[] = []
    const companyIds: string[] = []
    const carrierIds: string[] = []

    try {
      const sender = await createVerifiedUserWithCompany({
        email: `r3-conf-cust-${unique}@shipswift.example`,
        name: "R3 Customer",
        companyName: `R3 Confirm Co ${unique}`,
      })
      userIds.push(sender.userId)
      companyIds.push(sender.companyId)

      const staff = await createAssuredStaffUser({
        email: `r3-conf-ops-${unique}@shipswift.example`,
        name: "R3 Staff",
        assignedCompanyIds: [sender.companyId],
      })
      userIds.push(staff.userId)

      const carrierRes = await createCarrierRoute(
        new Request("http://localhost:3000/api/v1/carriers", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
          },
          body: JSON.stringify({
            name: `R3 Carrier ${unique}`,
            service: "Ocean freight",
            contactEmail: "carrier@shipswift.example",
          }),
        }),
      )
      expect(carrierRes.status).toBe(201)
      const carrierJson = (await carrierRes.json()) as { data: { id: string } }
      carrierIds.push(carrierJson.data.id)

      const { bookingId } = await createAcceptedBooking({
        customerCookie: sender.cookie,
        staffCookie: staff.cookie,
        companyId: sender.companyId,
      })

      // Backdate unconfirmed booking past SLA -> automatic sweep opens 1 deduplicated exception without manual POST
      await prisma.booking.update({
        where: { id: bookingId },
        data: { createdAt: new Date(Date.now() - 6 * 60 * 60_000) },
      })

      const worker = createWorkerRuntime()
      const sweptFirst = await worker.sweepOverdueConfirmations({ olderThanMinutes: 60 })
      const sweptSecond = await worker.sweepOverdueConfirmations({ olderThanMinutes: 60 })
      expect(sweptFirst).toBeGreaterThanOrEqual(1)
      expect(sweptSecond).toBe(0)

      const exList = await listExceptionsRoute(
        new Request("http://localhost:3000/api/v1/exceptions?status=open", {
          headers: { cookie: staff.cookie },
        }),
      )
      const exListJson = (await exList.json()) as { data: Array<{ id: string; bookingId: string }> }
      expect(exListJson.data.filter((e) => e.bookingId === bookingId)).toHaveLength(1)

      const exceptionId = exListJson.data.find((e) => e.bookingId === bookingId)!.id
      const updateExRes = await updateExceptionRoute(
        new Request(`http://localhost:3000/api/v1/exceptions/${exceptionId}`, {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
          },
          body: JSON.stringify({
            status: "in_progress",
            lastCustomerUpdate: "Told customer carrier slot pending today.",
          }),
        }),
        { params: Promise.resolve({ exceptionId }) },
      )
      expect(updateExRes.status).toBe(200)

      // Subsequent sweep must not duplicate or clobber operator notes
      const sweptThird = await worker.sweepOverdueConfirmations({ olderThanMinutes: 60 })
      expect(sweptThird).toBe(0)
      await worker.stop()

      // Manual POST with same bookingId & type still deduplicates cleanly (200)
      const dupEx = await createExceptionRoute(
        new Request("http://localhost:3000/api/v1/exceptions", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
          },
          body: JSON.stringify({
            companyId: sender.companyId,
            bookingId,
            exceptionType: "overdue_carrier_confirmation",
            reason: "Duplicate delay trigger",
          }),
        }),
      )
      expect(dupEx.status).toBe(200)

      // Confirm booking concurrently twice -> 1 shipment created, repeated confirmation returns same shipment
      const confirmPayload = JSON.stringify({
        carrierId: carrierJson.data.id,
        carrierReference: `MAEU-${unique}`,
      })
      const [c1, c2] = await Promise.all([
        confirmBookingRoute(
          new Request(`http://localhost:3000/api/v1/bookings/${bookingId}/confirm`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: "http://localhost:3000",
              cookie: staff.cookie,
              "idempotency-key": `conf-k1-${unique}`,
            },
            body: confirmPayload,
          }),
          { params: Promise.resolve({ bookingId }) },
        ),
        confirmBookingRoute(
          new Request(`http://localhost:3000/api/v1/bookings/${bookingId}/confirm`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: "http://localhost:3000",
              cookie: staff.cookie,
              "idempotency-key": `conf-k2-${unique}`,
            },
            body: confirmPayload,
          }),
          { params: Promise.resolve({ bookingId }) },
        ),
      ])
      const j1 = (await c1.json()) as { data: { shipmentId: string } }
      const j2 = (await c2.json()) as { data: { shipmentId: string } }
      expect(j1.data.shipmentId).toBe(j2.data.shipmentId)

      const shipmentCount = await prisma.shipment.count({ where: { bookingId } })
      expect(shipmentCount).toBe(1)

      // Exception resolved automatically upon confirmation while preserving history
      const resolvedEx = await prisma.exceptionItem.findUniqueOrThrow({
        where: { id: exceptionId },
      })
      expect(resolvedEx.status).toBe("resolved")
      expect(resolvedEx.lastCustomerUpdate).toContain("Told customer")

      const admin = new PrismaAdminRepository()
      const shipment = await prisma.shipment.findUniqueOrThrow({
        where: { id: j1.data.shipmentId },
      })
      const now = new Date(Date.now() + 1000)
      const callback = async (
        status: "in_transit" | "booked" | "delivered" | "cancelled",
        occurredAt: Date,
        carrierSlug = carrierJson.data.id,
      ) => {
        const data = {
          carrierSlug,
          externalEventId: randomUUID(),
          eventType: "milestone",
          status,
          shipmentReference: shipment.reference,
          occurredAt,
          rawPayload: { status },
          requestId: randomUUID(),
        }
        const receipts = await Promise.all([
          admin.ingestCarrierWebhookAtomic(data),
          admin.ingestCarrierWebhookAtomic(data),
        ])
        expect(receipts.filter((x) => x.deduplicated)).toHaveLength(1)
        const id = receipts[0].webhookEventId
        const jobs = await prisma.outboxEvent.findMany({ where: { aggregateId: id } })
        expect(jobs).toHaveLength(1)
        expect(
          await prisma.shipmentEvent.count({ where: { externalEventId: "carrier:" + id } }),
        ).toBe(0)
        await processCarrierWebhook(jobs[0]!.payload)
        await processCarrierWebhook(jobs[0]!.payload)
        const result = await prisma.webhookEvent.findUniqueOrThrow({ where: { id } })
        expect(
          await prisma.shipmentEvent.count({ where: { externalEventId: "carrier:" + id } }),
        ).toBe(result.status === "processed" ? 1 : 0)
        await prisma.outboxEvent.deleteMany({ where: { aggregateId: id } })
        await prisma.webhookEvent.delete({ where: { id } })
        return result.status
      }
      expect(await callback("in_transit", now)).toBe("processed")
      expect(await callback("booked", new Date(now.getTime() - 2000))).toBe("processed")
      expect(await callback("delivered", now)).toBe("failed")
      expect(await callback("cancelled", now)).toBe("failed")
      expect(await callback("in_transit", now, randomUUID())).toBe("failed")
      expect(await prisma.shipment.findUnique({ where: { id: shipment.id } })).toMatchObject({
        status: "in_transit",
        lastMilestoneAt: now,
      })

      const filters = {
        scopedCompanyIds: [sender.companyId],
        fromDate: null,
        toDate: null,
        fromRaw: null,
        toRaw: null,
        service: shipment.service,
      }
      await prisma.exceptionItem.create({
        data: {
          companyId: sender.companyId,
          shipmentId: shipment.id,
          bookingId,
          reason: "Awaiting response",
          exceptionType: "delivery_exception",
        },
      })
      await prisma.bookingChangeRequest.createMany({
        data: [1, 2].map((index) => ({
          companyId: sender.companyId,
          shipmentId: shipment.id,
          bookingId,
          type: "amendment" as const,
          reason: "Correction " + index,
          reference: randomUUID(),
          requestedById: sender.userId,
        })),
      })
      expect(
        (await admin.buildOperationsReport(filters)).summary.shipmentsRequiringManualCorrection,
      ).toBe(0)
      await prisma.bookingChangeRequest.updateMany({
        where: { bookingId },
        data: { status: "approved", decidedAt: new Date(), decidedById: staff.userId },
      })
      const report = await admin.buildOperationsReport(filters)
      expect(report.summary).toMatchObject({
        shipmentsRequiringManualCorrection: 1,
        manualCorrectionRatio: 1,
        openExceptionsCount: 1,
      })
      expect(report.shipmentRows[0]?.correctionReasons).toHaveLength(2)
      const opsCsvLines = buildOperationsReportCsv(report).trim().split("\n")
      const shipHeaderIdx = opsCsvLines.findIndex((line) => line.startsWith("shipment_reference,"))
      expect(shipHeaderIdx).toBeGreaterThan(0)
      expect(opsCsvLines[shipHeaderIdx + 1]?.split(",").at(-2)).toBe("1")
      expect(
        (await admin.buildOperationsReport({ ...filters, service: "Air freight" })).summary
          .openExceptionsCount,
      ).toBe(0)
      expect((await admin.buildFinanceReport(filters)).shipmentMarginRows[0]).toMatchObject({
        actualMarginMinor: null,
        varianceMinor: null,
        provisionalReason: "Awaiting issued invoice",
      })
      // Separate booking rejection creates zero shipments
      const second = await createAcceptedBooking({
        customerCookie: sender.cookie,
        staffCookie: staff.cookie,
        companyId: sender.companyId,
      })
      const rejRes = await rejectBookingRoute(
        new Request(`http://localhost:3000/api/v1/bookings/${second.bookingId}/reject`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
          },
          body: JSON.stringify({ reason: "No vessel capacity on lane." }),
        }),
        { params: Promise.resolve({ bookingId: second.bookingId }) },
      )
      expect(rejRes.status).toBe(200)
      const rejJson = (await rejRes.json()) as {
        data: { status: string; shipmentId: string | null }
      }
      expect(rejJson.data.status).toBe("rejected")
      expect(rejJson.data.shipmentId).toBeNull()
    } finally {
      await cleanupR3Fixtures({ companyIds, userIds, carrierIds })
    }
  }, 20_000)

  it("handles cargo intake rejection + replacement, delayed milestones, delivery exception, party visibility, addresses, and public tracking", async () => {
    const prisma = getPrismaClient()
    const unique = Date.now()
    const userIds: string[] = []
    const companyIds: string[] = []
    const carrierIds: string[] = []

    try {
      const sender = await createVerifiedUserWithCompany({
        email: `r3-sender-${unique}@shipswift.example`,
        name: "Sender Admin",
        companyName: `Sender Co ${unique}`,
      })
      const recipient = await createVerifiedUserWithCompany({
        email: `r3-recip-${unique}@shipswift.example`,
        name: "Recipient User",
        companyName: `Recipient Co ${unique}`,
      })
      const payer = await createVerifiedUserWithCompany({
        email: `r3-payer-${unique}@shipswift.example`,
        name: "Payer User",
        companyName: `Payer Co ${unique}`,
      })
      const unrelated = await createVerifiedUserWithCompany({
        email: `r3-other-${unique}@shipswift.example`,
        name: "Unrelated User",
        companyName: `Unrelated Co ${unique}`,
      })
      userIds.push(sender.userId, recipient.userId, payer.userId, unrelated.userId)
      companyIds.push(sender.companyId, recipient.companyId, payer.companyId, unrelated.companyId)

      const staff = await createAssuredStaffUser({
        email: `r3-ops2-${unique}@shipswift.example`,
        name: "Ops Lead",
        assignedCompanyIds: [sender.companyId, recipient.companyId, payer.companyId],
      })
      userIds.push(staff.userId)

      const carrier = await prisma.carrier.create({
        data: { name: `Sky Carrier ${unique}`, service: "Ocean freight", status: "active" },
      })
      carrierIds.push(carrier.id)

      // Saved address snapshot isolation
      const addrRes = await createAddressRoute(
        new Request("http://localhost:3000/api/v1/addresses", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: sender.cookie,
          },
          body: JSON.stringify({
            label: "Apapa Dock",
            companyName: `Sender Co ${unique}`,
            contactName: "Ada Sender",
            streetLine1: "14 Wharf Road",
            city: "Lagos",
            country: "Nigeria",
            phone: "+234800111",
          }),
        }),
      )
      expect(addrRes.status).toBe(201)
      const addrJson = (await addrRes.json()) as { data: { id: string } }
      const addressId = addrJson.data.id

      const { bookingId } = await createAcceptedBooking({
        customerCookie: sender.cookie,
        staffCookie: staff.cookie,
        companyId: sender.companyId,
      })

      const patchBk = await patchBookingRoute(
        new Request(`http://localhost:3000/api/v1/bookings/${bookingId}`, {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: sender.cookie,
          },
          body: JSON.stringify({ collectionAddressId: addressId }),
        }),
        { params: Promise.resolve({ bookingId }) },
      )
      expect(patchBk.status).toBe(200)

      // Update and soft-delete the saved address -> booking snapshot stays intact
      await patchAddressRoute(
        new Request(`http://localhost:3000/api/v1/addresses/${addressId}`, {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: sender.cookie,
          },
          body: JSON.stringify({ streetLine1: "99 Changed Rd" }),
        }),
        { params: Promise.resolve({ addressId }) },
      )
      await deleteAddressRoute(
        new Request(`http://localhost:3000/api/v1/addresses/${addressId}`, {
          method: "DELETE",
          headers: { origin: "http://localhost:3000", cookie: sender.cookie },
        }),
        { params: Promise.resolve({ addressId }) },
      )
      const listAddr = await listAddressesRoute(
        new Request("http://localhost:3000/api/v1/addresses", {
          headers: { cookie: sender.cookie },
        }),
      )
      expect(((await listAddr.json()) as { data: unknown[] }).data).toHaveLength(0)

      const bkAfterAddr = await getBookingRoute(
        new Request(`http://localhost:3000/api/v1/bookings/${bookingId}`, {
          headers: { cookie: sender.cookie },
        }),
        { params: Promise.resolve({ bookingId }) },
      )
      const bkAfterAddrJson = (await bkAfterAddr.json()) as {
        data: { collectionAddressSnapshot: { streetLine1: string } }
      }
      expect(bkAfterAddrJson.data.collectionAddressSnapshot.streetLine1).toBe("14 Wharf Road")

      // Confirm booking -> creates shipment
      const confRes = await confirmBookingRoute(
        new Request(`http://localhost:3000/api/v1/bookings/${bookingId}/confirm`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
            "idempotency-key": `conf-s-${unique}`,
          },
          body: JSON.stringify({ carrierId: carrier.id, carrierReference: `SKY-${unique}` }),
        }),
        { params: Promise.resolve({ bookingId }) },
      )
      const confJson = (await confRes.json()) as {
        data: { shipmentId: string; shipmentReference: string }
      }
      const { shipmentId } = confJson.data

      // Cargo invoice: 10 declared, 8 observed -> rejected_at_intake; replacement 8 intact -> accepted
      const ci1Res = await createCargoInvoiceRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipmentId}/cargo-invoices`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: sender.cookie,
            "idempotency-key": `ci1-${unique}`,
          },
          body: JSON.stringify({
            declaredCartonCount: 10,
            goodsSummary: "Retail fixtures",
            declaredValueMinor: 500_000,
            currency: "USD",
            submitImmediately: true,
          }),
        }),
        { params: Promise.resolve({ shipmentId }) },
      )
      expect(ci1Res.status).toBe(201)
      const ci1Json = (await ci1Res.json()) as { data: { id: string } }

      const insp1Res = await recordIntakeInspectionRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipmentId}/intake-inspection`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
            "idempotency-key": `insp1-${unique}`,
          },
          body: JSON.stringify({
            cargoInvoiceId: ci1Json.data.id,
            observedCartons: 8,
            condition: "shortage",
            reason: "Only 8 cartons arrived at dock",
            heldCartonsAction: "8 cartons held for sender confirmation",
          }),
        }),
        { params: Promise.resolve({ shipmentId }) },
      )
      expect(insp1Res.status).toBe(201)
      const insp1Json = (await insp1Res.json()) as { data: { shipmentStatus: string } }
      expect(insp1Json.data.shipmentStatus).toBe("rejected_at_intake")

      // Rejected intake closes BOTH original booking and original shipment to further movement
      const closedOrigBooking = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } })
      expect(closedOrigBooking.status).toBe("rejected")

      const blockedMilestone = await recordShipmentEventRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipmentId}/events`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
          },
          body: JSON.stringify({
            status: "in_transit",
            title: "Should fail on rejected shipment",
            occurredAt: new Date().toISOString(),
          }),
        }),
        { params: Promise.resolve({ shipmentId }) },
      )
      expect(blockedMilestone.status).toBe(409)

      // Replacement cargo invoice gets a fresh booking reference while keeping original booking/shipment closed
      const ci2Res = await createCargoInvoiceRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipmentId}/cargo-invoices`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: sender.cookie,
            "idempotency-key": `ci2-${unique}`,
          },
          body: JSON.stringify({
            declaredCartonCount: 8,
            goodsSummary: "Retail fixtures (corrected)",
            declaredValueMinor: 400_000,
            currency: "USD",
            submitImmediately: true,
            replacesInvoiceId: ci1Json.data.id,
          }),
        }),
        { params: Promise.resolve({ shipmentId }) },
      )
      expect(ci2Res.status).toBe(201)
      const ci2Json = (await ci2Res.json()) as {
        data: { id: string; bookingId: string; shipmentId: string | null }
        replacementBookingId: string
        replacementBookingReference: string
      }
      expect(ci2Json.replacementBookingId).toBeTruthy()
      expect(ci2Json.replacementBookingId).not.toBe(bookingId)
      expect(ci2Json.data.bookingId).toBe(ci2Json.replacementBookingId)
      expect(ci2Json.data.shipmentId).toBeNull()

      const stillRejectedBooking = await prisma.booking.findUniqueOrThrow({
        where: { id: bookingId },
      })
      const stillRejectedShipment = await prisma.shipment.findUniqueOrThrow({
        where: { id: shipmentId },
      })
      expect(stillRejectedBooking.status).toBe("rejected")
      expect(stillRejectedShipment.status).toBe("rejected_at_intake")

      // Operations confirms the replacement booking -> creates a fresh shipment with replacement invoice linked
      const conf2Res = await confirmBookingRoute(
        new Request(
          `http://localhost:3000/api/v1/bookings/${ci2Json.replacementBookingId}/confirm`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: "http://localhost:3000",
              cookie: staff.cookie,
              "idempotency-key": `conf-repl-${unique}`,
            },
            body: JSON.stringify({
              carrierId: carrier.id,
              carrierReference: `SKY-REPL-${unique}`,
            }),
          },
        ),
        { params: Promise.resolve({ bookingId: ci2Json.replacementBookingId }) },
      )
      expect(conf2Res.status).toBe(201)
      const conf2Json = (await conf2Res.json()) as {
        data: { shipmentId: string; shipmentReference: string }
      }
      const shipmentId2 = conf2Json.data.shipmentId
      const shipmentReference2 = conf2Json.data.shipmentReference
      expect(shipmentId2).not.toBe(shipmentId)

      // Replacement shipment cannot depart or be delivered before an accepted origin intake inspection
      const blockedDispatchBeforeIntake = await recordShipmentEventRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipmentId2}/events`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
          },
          body: JSON.stringify({
            status: "in_transit",
            title: "Premature departure",
            occurredAt: new Date().toISOString(),
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipmentId2 }) },
      )
      expect(blockedDispatchBeforeIntake.status).toBe(409)

      const blockedDeliveryBeforeIntake = await recordDeliveryRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipmentId2}/delivery`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
            "idempotency-key": `del-pre-intake-${unique}`,
          },
          body: JSON.stringify({
            receivedByName: "Premature Receiver",
            deliveredAt: new Date().toISOString(),
            timezone: "UTC",
            condition: "received_in_good_condition",
            observedPackages: 8,
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipmentId2 }) },
      )
      expect(blockedDeliveryBeforeIntake.status).toBe(409)

      const insp2Res = await recordIntakeInspectionRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipmentId2}/intake-inspection`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
            "idempotency-key": `insp2-${unique}`,
          },
          body: JSON.stringify({
            cargoInvoiceId: ci2Json.data.id,
            observedCartons: 8,
            condition: "intact",
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipmentId2 }) },
      )
      expect(insp2Res.status).toBe(201)
      expect(
        ((await insp2Res.json()) as { data: { shipmentStatus: string } }).data.shipmentStatus,
      ).toBe("awaiting_pickup")

      // Original 10-carton invoice still preserves 10 cartons & rejected_at_intake
      const origCi = await prisma.cargoInvoice.findUniqueOrThrow({ where: { id: ci1Json.data.id } })
      expect(origCi.declaredCartonCount).toBe(10)
      expect(origCi.status).toBe("rejected_at_intake")

      // Delayed out-of-order milestone test on active shipmentId2
      const tLate = new Date(Date.now() + 3600_000).toISOString()
      const tEarlier = new Date(Date.now() + 1800_000).toISOString()
      await recordShipmentEventRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipmentId2}/events`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
          },
          body: JSON.stringify({
            status: "in_transit",
            title: "Departed Lagos port",
            location: "Lagos Port",
            occurredAt: tLate,
            internalNote: "Staff margin review note",
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipmentId2 }) },
      )
      const delayedEvRes = await recordShipmentEventRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipmentId2}/events`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
          },
          body: JSON.stringify({
            status: "awaiting_pickup",
            title: "Gate check-in (delayed feed)",
            location: "Apapa Gate",
            occurredAt: tEarlier,
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipmentId2 }) },
      )
      expect(delayedEvRes.status).toBe(201)
      const delayedJson = (await delayedEvRes.json()) as {
        data: { status: string; events: Array<{ title: string }> }
      }
      expect(delayedJson.data.status).toBe("in_transit")
      const idxEarly = delayedJson.data.events.findIndex((e) => e.title.includes("Gate check-in"))
      const idxLate = delayedJson.data.events.findIndex((e) => e.title.includes("Departed Lagos"))
      expect(idxEarly).toBeLessThan(idxLate)

      // Assign distinct recipient & payer companies (and revoke sender from recipient/payer)
      await updateShipmentAssignmentRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipmentId2}/assignment`, {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
          },
          body: JSON.stringify({
            parties: [
              { companyId: sender.companyId, role: "recipient", active: false },
              { companyId: sender.companyId, role: "payer", active: false },
              { companyId: recipient.companyId, role: "recipient", active: true },
              { companyId: payer.companyId, role: "payer", active: true },
            ],
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipmentId2 }) },
      )

      // Delivery integrity: even if caller enters expectedPackages: 6 & observedPackages: 6 + good condition,
      // server uses 8 cartons from accepted intake -> marks delivery_exception and withholds delivered status!
      const delRes = await recordDeliveryRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipmentId2}/delivery`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
            "idempotency-key": `del-exc-${unique}`,
          },
          body: JSON.stringify({
            receivedByName: "Bram Receiver",
            deliveredAt: new Date(Date.now() + 7200_000).toISOString(),
            timezone: "Europe/Amsterdam",
            condition: "received_in_good_condition",
            expectedPackages: 6,
            observedPackages: 6,
            evidenceNotes: "Caller attempted 6/6 completion despite 8 accepted cartons",
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipmentId2 }) },
      )
      expect(delRes.status).toBe(201)
      const delJson = (await delRes.json()) as {
        data: { delivery: { outcome: string; expectedPackages: number }; shipmentStatus: string }
      }
      expect(delJson.data.delivery.expectedPackages).toBe(8)
      expect(delJson.data.delivery.outcome).toBe("delivery_exception")
      expect(delJson.data.shipmentStatus).toBe("in_transit")

      const autoClaims = await prisma.claim.findMany({
        where: { shipmentId: shipmentId2 },
        orderBy: [{ createdAt: "desc" }],
      })
      expect(autoClaims).toHaveLength(1)
      expect(autoClaims[0]?.claimType).toBe("missing_cargo")
      expect(autoClaims[0]?.status).toBe("open")
      expect(autoClaims[0]?.intakeEligibility).toBe("eligible")

      // Completed delivery cannot be reversed by a late cargo invoice / intake inspection
      const thirdBooking = await createAcceptedBooking({
        customerCookie: sender.cookie,
        staffCookie: staff.cookie,
        companyId: sender.companyId,
      })
      const conf3Res = await confirmBookingRoute(
        new Request(`http://localhost:3000/api/v1/bookings/${thirdBooking.bookingId}/confirm`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
            "idempotency-key": `conf3-${unique}`,
          },
          body: JSON.stringify({ carrierId: carrier.id, carrierReference: `SKY-3-${unique}` }),
        }),
        { params: Promise.resolve({ bookingId: thirdBooking.bookingId }) },
      )
      const shipmentId3 = ((await conf3Res.json()) as { data: { shipmentId: string } }).data
        .shipmentId
      const lateCandidateInvoice = await prisma.cargoInvoice.create({
        data: {
          reference: `CI-LATE-${unique}`,
          shipmentId: shipmentId3,
          bookingId: thirdBooking.bookingId,
          companyId: sender.companyId,
          declaredCartonCount: 10,
          goodsSummary: "Submitted before delivery",
          declaredValueMinor: 100_000,
          currency: "USD",
          status: "submitted",
          submittedAt: new Date(),
        },
      })
      const completeDelRes = await recordDeliveryRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipmentId3}/delivery`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
            "idempotency-key": `del-ok-${unique}`,
          },
          body: JSON.stringify({
            receivedByName: "Clean Receiver",
            deliveredAt: new Date().toISOString(),
            timezone: "UTC",
            condition: "received_in_good_condition",
            observedPackages: 10,
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipmentId3 }) },
      )
      expect(completeDelRes.status).toBe(201)
      expect(
        ((await completeDelRes.json()) as { data: { shipmentStatus: string } }).data.shipmentStatus,
      ).toBe("delivered")

      const lateIntakeRes = await recordIntakeInspectionRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipmentId3}/intake-inspection`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
            "idempotency-key": `insp-late-${unique}`,
          },
          body: JSON.stringify({
            cargoInvoiceId: lateCandidateInvoice.id,
            observedCartons: 5,
            condition: "shortage",
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipmentId3 }) },
      )
      expect(lateIntakeRes.status).toBe(409)
      const deliveredShipmentCheck = await prisma.shipment.findUniqueOrThrow({
        where: { id: shipmentId3 },
      })
      expect(deliveredShipmentCheck.status).toBe("delivered")

      // Party visibility checks: recipient sees delivery without rates/internalNote; unrelated denied
      const recipGet = await getShipmentRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipmentId2}`, {
          headers: { cookie: recipient.cookie },
        }),
        { params: Promise.resolve({ shipmentId: shipmentId2 }) },
      )
      expect(recipGet.status).toBe(200)
      const recipData = (await recipGet.json()) as {
        data: {
          delivery: { outcome: string } | null
          agreedSellingMinor?: number
          events: Array<{ internalNote?: string }>
        }
      }
      expect(recipData.data.delivery?.outcome).toBe("delivery_exception")
      expect(recipData.data.agreedSellingMinor).toBeUndefined()
      expect(recipData.data.events.every((e) => e.internalNote === undefined)).toBe(true)

      const unrelatedGet = await getShipmentRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipmentId2}`, {
          headers: { cookie: unrelated.cookie },
        }),
        { params: Promise.resolve({ shipmentId: shipmentId2 }) },
      )
      expect(unrelatedGet.status).toBe(403)

      // Public tracking lookup excludes PII, company name, pricing, and internal notes
      const trackRes = await publicTrackingRoute(
        new Request("http://localhost:3000/api/v1/public/tracking/lookup", {
          method: "POST",
          headers: { "content-type": "application/json", origin: "http://localhost:3000" },
          body: JSON.stringify({ reference: shipmentReference2 }),
        }),
      )
      expect(trackRes.status).toBe(200)
      const trackJson = (await trackRes.json()) as { data: Record<string, unknown> }
      expect(trackJson.data.reference).toBe(shipmentReference2)
      expect(trackJson.data.companyName).toBeUndefined()
      expect(trackJson.data.agreedSellingMinor).toBeUndefined()

      // Notifications & batch mark read
      const notifRes = await listNotificationsRoute(
        new Request("http://localhost:3000/api/v1/notifications", {
          headers: { cookie: sender.cookie },
        }),
      )
      const notifJson = (await notifRes.json()) as {
        data: Array<{ id: string }>
        meta: { unreadCount: number }
      }
      expect(notifJson.meta.unreadCount).toBeGreaterThan(0)
      const markReadRes = await markNotificationsReadRoute(
        new Request("http://localhost:3000/api/v1/notifications/read", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: sender.cookie,
          },
          body: JSON.stringify({ before: new Date(Date.now() + 60_000).toISOString() }),
        }),
      )
      expect(markReadRes.status).toBe(200)

      // Pickup & booking cancellation approval cancels replacement shipment and open pickups
      const pickupRes = await createPickupRoute(
        new Request("http://localhost:3000/api/v1/pickups", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: sender.cookie,
          },
          body: JSON.stringify({
            shipmentId: shipmentId2,
            scheduledDate: "2026-12-18",
            windowLabel: "09:00–12:00",
            timezone: "Africa/Lagos",
            contactName: "Ada Sender",
          }),
        }),
      )
      expect(pickupRes.status).toBe(201)
      const pickupJson = (await pickupRes.json()) as { data: { id: string } }

      const cancelReqRes = await requestCancellationRoute(
        new Request(
          `http://localhost:3000/api/v1/bookings/${ci2Json.replacementBookingId}/cancellations`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: "http://localhost:3000",
              cookie: sender.cookie,
              "idempotency-key": `cancel-${unique}`,
            },
            body: JSON.stringify({ reason: "Customer order postponed." }),
          },
        ),
        { params: Promise.resolve({ bookingId: ci2Json.replacementBookingId }) },
      )
      expect(cancelReqRes.status).toBe(201)
      const cancelReqJson = (await cancelReqRes.json()) as { data: { id: string } }

      const decideRes = await decideBookingChangeRoute(
        new Request(
          `http://localhost:3000/api/v1/booking-requests/${cancelReqJson.data.id}/decision`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: "http://localhost:3000",
              cookie: staff.cookie,
              "idempotency-key": `decide-${unique}`,
            },
            body: JSON.stringify({
              decision: "approved",
              decisionReason: "Cancelled before sailing.",
              carrierOutcome: "Slot released without fee.",
            }),
          },
        ),
        { params: Promise.resolve({ requestId: cancelReqJson.data.id }) },
      )
      expect(decideRes.status).toBe(200)

      const [cancelledShipment, cancelledPickup] = await Promise.all([
        prisma.shipment.findUniqueOrThrow({ where: { id: shipmentId2 } }),
        prisma.pickup.findUniqueOrThrow({ where: { id: pickupJson.data.id } }),
      ])
      expect(cancelledShipment.status).toBe("cancelled")
      expect(cancelledPickup.status).toBe("cancelled")

      // Drain outbox via worker runtime
      const worker = createWorkerRuntime()
      await worker.start()
      await worker.dispatchPending()
      await worker.waitUntilDrained(10_000)
      await worker.stop()
    } finally {
      await cleanupR3Fixtures({ companyIds, userIds, carrierIds })
    }
  }, 30_000)

  it("cleanupR3Fixtures preserves unrelated outbox jobs across the database", async () => {
    const prisma = getPrismaClient()
    const unrelatedAggregateId = crypto.randomUUID()
    const unrelatedJob = await prisma.outboxEvent.create({
      data: {
        eventType: "fulfilment.notify_shipment_milestone",
        aggregateType: "shipment",
        aggregateId: unrelatedAggregateId,
        payload: { test: "unrelated" },
      },
    })
    try {
      await cleanupR3Fixtures({ companyIds: [crypto.randomUUID()], userIds: [], carrierIds: [] })
      const stillPresent = await prisma.outboxEvent.findUnique({ where: { id: unrelatedJob.id } })
      expect(stillPresent).not.toBeNull()
    } finally {
      await prisma.outboxEvent.deleteMany({ where: { id: unrelatedJob.id } })
    }
  })

  it("allows complete 8/8 delivery after replacement intake inspection and sweeps past 100 overdue bookings", async () => {
    const prisma = getPrismaClient()
    const unique = Date.now()
    const userIds: string[] = []
    const companyIds: string[] = []
    const carrierIds: string[] = []

    try {
      const sender = await createVerifiedUserWithCompany({
        email: `r3-repl-sweep-cust-${unique}@shipswift.example`,
        name: "Repl Sweep Customer",
        companyName: `Repl Sweep Co ${unique}`,
      })
      userIds.push(sender.userId)
      companyIds.push(sender.companyId)

      const staff = await createAssuredStaffUser({
        email: `r3-repl-sweep-ops-${unique}@shipswift.example`,
        name: "Repl Sweep Ops",
        assignedCompanyIds: [sender.companyId],
      })
      userIds.push(staff.userId)

      const carrier = await prisma.carrier.create({
        data: { name: `Repl Carrier ${unique}`, service: "Ocean freight", status: "active" },
      })
      carrierIds.push(carrier.id)

      // 1. Replacement shipment: 10-carton quote -> 8/10 rejected -> 8-carton replacement -> 8/8 accepted -> 8/8 delivered
      const orig = await createAcceptedBooking({
        customerCookie: sender.cookie,
        staffCookie: staff.cookie,
        companyId: sender.companyId,
      })
      const confOrig = await confirmBookingRoute(
        new Request(`http://localhost:3000/api/v1/bookings/${orig.bookingId}/confirm`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
            "idempotency-key": `conf-orig8-${unique}`,
          },
          body: JSON.stringify({ carrierId: carrier.id, carrierReference: `C1-${unique}` }),
        }),
        { params: Promise.resolve({ bookingId: orig.bookingId }) },
      )
      const shipOrigId = ((await confOrig.json()) as { data: { shipmentId: string } }).data
        .shipmentId

      const ciOrigRes = await createCargoInvoiceRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipOrigId}/cargo-invoices`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: sender.cookie,
            "idempotency-key": `ci-orig8-${unique}`,
          },
          body: JSON.stringify({
            declaredCartonCount: 10,
            goodsSummary: "Hardware",
            declaredValueMinor: 200_000,
            currency: "USD",
            submitImmediately: true,
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipOrigId }) },
      )
      const ciOrigId = ((await ciOrigRes.json()) as { data: { id: string } }).data.id

      await recordIntakeInspectionRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipOrigId}/intake-inspection`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
            "idempotency-key": `insp-orig8-${unique}`,
          },
          body: JSON.stringify({
            cargoInvoiceId: ciOrigId,
            observedCartons: 8,
            condition: "shortage",
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipOrigId }) },
      )

      const ciReplRes = await createCargoInvoiceRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipOrigId}/cargo-invoices`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: sender.cookie,
            "idempotency-key": `ci-repl8-${unique}`,
          },
          body: JSON.stringify({
            declaredCartonCount: 8,
            goodsSummary: "Hardware (8 cartons)",
            declaredValueMinor: 160_000,
            currency: "USD",
            submitImmediately: true,
            replacesInvoiceId: ciOrigId,
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipOrigId }) },
      )
      const ciReplJson = (await ciReplRes.json()) as {
        data: { id: string }
        replacementBookingId: string
      }

      const confReplRes = await confirmBookingRoute(
        new Request(
          `http://localhost:3000/api/v1/bookings/${ciReplJson.replacementBookingId}/confirm`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: "http://localhost:3000",
              cookie: staff.cookie,
              "idempotency-key": `conf-repl8-${unique}`,
            },
            body: JSON.stringify({ carrierId: carrier.id, carrierReference: `C2-${unique}` }),
          },
        ),
        { params: Promise.resolve({ bookingId: ciReplJson.replacementBookingId }) },
      )
      const shipReplId = ((await confReplRes.json()) as { data: { shipmentId: string } }).data
        .shipmentId

      // Blocked before intake inspection
      const preIntakeTransit = await recordShipmentEventRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipReplId}/events`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
          },
          body: JSON.stringify({
            status: "in_transit",
            title: "Blocked before intake",
            occurredAt: new Date().toISOString(),
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipReplId }) },
      )
      expect(preIntakeTransit.status).toBe(409)

      // Inspecting a separate 6-carton declaration on the replacement shipment must NOT satisfy
      // the replacement declaration gate or override the 8-carton replacement count
      const ciOtherRes = await createCargoInvoiceRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipReplId}/cargo-invoices`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: sender.cookie,
            "idempotency-key": `ci-other6-${unique}`,
          },
          body: JSON.stringify({
            declaredCartonCount: 6,
            goodsSummary: "Separate 6-carton declaration",
            declaredValueMinor: 90_000,
            currency: "USD",
            submitImmediately: true,
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipReplId }) },
      )
      expect(ciOtherRes.status).toBe(201)
      const ciOtherId = ((await ciOtherRes.json()) as { data: { id: string } }).data.id

      const acceptOther6 = await recordIntakeInspectionRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipReplId}/intake-inspection`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
            "idempotency-key": `insp-other6-${unique}`,
          },
          body: JSON.stringify({
            cargoInvoiceId: ciOtherId,
            observedCartons: 6,
            condition: "intact",
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipReplId }) },
      )
      expect(acceptOther6.status).toBe(201)

      const shipAfterWrongIntake = await getShipmentRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipReplId}`, {
          headers: { cookie: staff.cookie },
        }),
        { params: Promise.resolve({ shipmentId: shipReplId }) },
      )
      const shipAfterWrongIntakeJson = (await shipAfterWrongIntake.json()) as {
        data: { nextMilestone: string | null }
      }
      expect(shipAfterWrongIntakeJson.data.nextMilestone).not.toContain("ready for dispatch")
      expect(shipAfterWrongIntakeJson.data.nextMilestone).toContain(
        "requires origin intake inspection before dispatch",
      )

      const blockedTransitWithWrongInspection = await recordShipmentEventRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipReplId}/events`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
          },
          body: JSON.stringify({
            status: "in_transit",
            title: "Blocked while replacement invoice is still submitted",
            occurredAt: new Date().toISOString(),
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipReplId }) },
      )
      expect(blockedTransitWithWrongInspection.status).toBe(409)

      const blockedDeliveryWithWrongInspection = await recordDeliveryRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipReplId}/delivery`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
            "idempotency-key": `del-wrong6-${unique}`,
          },
          body: JSON.stringify({
            receivedByName: "Wrong Inspection Receiver",
            deliveredAt: new Date().toISOString(),
            timezone: "UTC",
            condition: "received_in_good_condition",
            observedPackages: 6,
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipReplId }) },
      )
      expect(blockedDeliveryWithWrongInspection.status).toBe(409)

      // Accept 8/8 intake inspection -> transit + 8/8 delivery succeeds as "delivered"
      const acceptReplIntake = await recordIntakeInspectionRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipReplId}/intake-inspection`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
            "idempotency-key": `insp-repl8-${unique}`,
          },
          body: JSON.stringify({
            cargoInvoiceId: ciReplJson.data.id,
            observedCartons: 8,
            condition: "intact",
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipReplId }) },
      )
      expect(acceptReplIntake.status).toBe(201)

      const shipAfterReplIntake = await getShipmentRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipReplId}`, {
          headers: { cookie: staff.cookie },
        }),
        { params: Promise.resolve({ shipmentId: shipReplId }) },
      )
      const shipAfterReplIntakeJson = (await shipAfterReplIntake.json()) as {
        data: { nextMilestone: string | null }
      }
      expect(shipAfterReplIntakeJson.data.nextMilestone).toBe(
        "Origin intake accepted; ready for dispatch",
      )

      const transitAfterIntake = await recordShipmentEventRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipReplId}/events`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
          },
          body: JSON.stringify({
            status: "in_transit",
            title: "Departed after intake acceptance",
            occurredAt: new Date().toISOString(),
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipReplId }) },
      )
      expect(transitAfterIntake.status).toBe(201)

      const del8Res = await recordDeliveryRoute(
        new Request(`http://localhost:3000/api/v1/shipments/${shipReplId}/delivery`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            cookie: staff.cookie,
            "idempotency-key": `del-repl8-${unique}`,
          },
          body: JSON.stringify({
            receivedByName: "Eight Carton Receiver",
            deliveredAt: new Date().toISOString(),
            timezone: "UTC",
            condition: "received_in_good_condition",
            observedPackages: 8,
          }),
        }),
        { params: Promise.resolve({ shipmentId: shipReplId }) },
      )
      expect(del8Res.status).toBe(201)
      const del8Json = (await del8Res.json()) as {
        data: { delivery: { expectedPackages: number; outcome: string }; shipmentStatus: string }
      }
      expect(del8Json.data.delivery.expectedPackages).toBe(8)
      expect(del8Json.data.delivery.outcome).toBe("delivered")
      expect(del8Json.data.shipmentStatus).toBe("delivered")

      // 2. Overdue confirmation worker sweep opens all 101 overdue bookings across successive sweeps
      const oldTimestamp = new Date(Date.now() - 24 * 60 * 60_000)
      const sweepFixtures = Array.from({ length: 101 }, (_, idx) => ({
        idx,
        quoteId: crypto.randomUUID(),
        versionId: crypto.randomUUID(),
        acceptanceId: crypto.randomUUID(),
        bookingId: crypto.randomUUID(),
      }))

      await prisma.quoteRequest.createMany({
        data: sweepFixtures.map((f) => ({
          id: f.quoteId,
          reference: `QT-SWEEP-${unique}-${f.idx}`,
          companyId: sender.companyId,
          createdById: sender.userId,
          origin: "Lagos, Nigeria",
          destination: "Rotterdam, Netherlands",
          service: "Ocean freight",
          status: "accepted" as const,
          submittedAt: oldTimestamp,
          acceptedAt: oldTimestamp,
        })),
      })
      await prisma.quoteVersion.createMany({
        data: sweepFixtures.map((f) => ({
          id: f.versionId,
          quoteRequestId: f.quoteId,
          versionNumber: 1,
          status: "accepted" as const,
          currency: "USD",
          totalAmountMinor: 100_000,
          estimatedCarrierCostMinor: 70_000,
          validUntil: new Date(Date.now() + 86400_000),
          createdById: staff.userId,
          issuedById: staff.userId,
          issuedAt: oldTimestamp,
        })),
      })
      await prisma.quoteAcceptance.createMany({
        data: sweepFixtures.map((f) => ({
          id: f.acceptanceId,
          quoteRequestId: f.quoteId,
          quoteVersionId: f.versionId,
          companyId: sender.companyId,
          acceptedById: sender.userId,
          acceptedTotalMinor: 100_000,
          acceptedEstimatedCostMinor: 70_000,
          currency: "USD",
        })),
      })
      await prisma.booking.createMany({
        data: sweepFixtures.map((f) => ({
          id: f.bookingId,
          reference: `BK-SWEEP-${unique}-${f.idx}`,
          quoteRequestId: f.quoteId,
          quoteAcceptanceId: f.acceptanceId,
          companyId: sender.companyId,
          status: "awaiting_carrier_confirmation" as const,
          service: "Ocean freight",
          origin: "Lagos, Nigeria",
          destination: "Rotterdam, Netherlands",
          currency: "USD",
          agreedSellingMinor: 100_000,
          estimatedCostMinor: 70_000,
          createdAt: new Date(oldTimestamp.getTime() + f.idx * 1000),
        })),
      })

      const worker = createWorkerRuntime()
      const firstSweep = await worker.sweepOverdueConfirmations({ olderThanMinutes: 60 })
      const secondSweep = await worker.sweepOverdueConfirmations({ olderThanMinutes: 60 })
      const thirdSweep = await worker.sweepOverdueConfirmations({ olderThanMinutes: 60 })
      await worker.stop()

      expect(firstSweep).toBe(100)
      expect(secondSweep).toBe(1)
      expect(thirdSweep).toBe(0)

      const openedTotal = await prisma.exceptionItem.count({
        where: {
          companyId: sender.companyId,
          exceptionType: "overdue_carrier_confirmation",
        },
      })
      expect(openedTotal).toBe(101)
    } finally {
      await cleanupR3Fixtures({ companyIds, userIds, carrierIds })
    }
  }, 30_000)

  it("locks candidate bookings during overdue sweep so concurrent confirmation never leaves an open exception", async () => {
    const prisma = getPrismaClient()
    const pool = getPgPool()
    if (!pool) {
      throw new Error("Expected PostgreSQL pool in integration test.")
    }
    const unique = Date.now()
    const userIds: string[] = []
    const companyIds: string[] = []
    const carrierIds: string[] = []

    try {
      const sender = await createVerifiedUserWithCompany({
        email: `r3-race-cust-${unique}@shipswift.example`,
        name: "Race Customer",
        companyName: `Race Co ${unique}`,
      })
      userIds.push(sender.userId)
      companyIds.push(sender.companyId)

      const staff = await createAssuredStaffUser({
        email: `r3-race-ops-${unique}@shipswift.example`,
        name: "Race Ops",
        assignedCompanyIds: [sender.companyId],
      })
      userIds.push(staff.userId)

      const carrier = await prisma.carrier.create({
        data: { name: `Race Carrier ${unique}`, service: "Ocean freight", status: "active" },
      })
      carrierIds.push(carrier.id)

      const { bookingId } = await createAcceptedBooking({
        customerCookie: sender.cookie,
        staffCookie: staff.cookie,
        companyId: sender.companyId,
      })

      await prisma.booking.update({
        where: { id: bookingId },
        data: { createdAt: new Date(Date.now() - 6 * 60 * 60_000) },
      })

      let signalSelected!: () => void
      const selectedDone = new Promise<void>((resolve) => {
        signalSelected = resolve
      })
      let releaseSweep!: () => void
      const sweepGate = new Promise<void>((resolve) => {
        releaseSweep = resolve
      })

      const origConnect = pool.connect.bind(pool)
      let hooked = false
      const connectSpy = async () => {
        const client = await origConnect()
        if (!hooked) {
          hooked = true
          const origQuery = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>
          client.query = (async (...args: unknown[]) => {
            const sql = typeof args[0] === "string" ? args[0] : ""
            const res = await origQuery(...args)
            if (sql.includes("FOR UPDATE OF b SKIP LOCKED")) {
              client.query = origQuery as typeof client.query
              signalSelected()
              await sweepGate
            }
            return res
          }) as typeof client.query
        }
        return client
      }
      pool.connect = connectSpy as typeof pool.connect

      let sweepPromise!: Promise<number>
      try {
        sweepPromise = detectOverdueCarrierConfirmationsPg({
          companyIds: [sender.companyId],
          olderThanMinutes: 60,
        })
        await selectedDone

        let confirmSettled = false
        const confirmPromise = confirmBookingRoute(
          new Request(`http://localhost:3000/api/v1/bookings/${bookingId}/confirm`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: "http://localhost:3000",
              cookie: staff.cookie,
              "idempotency-key": `conf-race-${unique}`,
            },
            body: JSON.stringify({
              carrierId: carrier.id,
              carrierReference: `RACE-${unique}`,
            }),
          }),
          { params: Promise.resolve({ bookingId }) },
        ).then((res) => {
          confirmSettled = true
          return res
        })

        // Confirmation waits on the sweep's booking row lock until sweep commits
        await new Promise((resolve) => setTimeout(resolve, 150))
        expect(confirmSettled).toBe(false)

        releaseSweep()
        const [openedCount, confirmRes] = await Promise.all([sweepPromise, confirmPromise])
        expect(openedCount).toBe(1)
        expect(confirmRes.status).toBe(201)
      } finally {
        pool.connect = origConnect
      }

      const [finalBooking, openExceptions] = await Promise.all([
        prisma.booking.findUniqueOrThrow({ where: { id: bookingId } }),
        prisma.exceptionItem.count({
          where: {
            bookingId,
            exceptionType: "overdue_carrier_confirmation",
            status: { in: ["open", "in_progress"] },
          },
        }),
      ])
      expect(finalBooking.status).toBe("confirmed")
      expect(openExceptions).toBe(0)
    } finally {
      await cleanupR3Fixtures({ companyIds, userIds, carrierIds })
    }
  }, 20_000)
})
