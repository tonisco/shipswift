import { createHmac, randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { afterAll, describe, expect, it } from "vitest"

import {
  GET as getCarrierRoute,
  PATCH as updateCarrierRoute,
} from "@/app/api/v1/carriers/[carrierId]/route"
import { GET as listCarriersRoute, POST as createCarrierRoute } from "@/app/api/v1/carriers/route"
import { POST as retryIntegrationEventRoute } from "@/app/api/v1/integrations/[integrationId]/events/[eventId]/retry/route"
import { GET as listIntegrationEventsRoute } from "@/app/api/v1/integrations/[integrationId]/events/route"
import { GET as listIntegrationsRoute } from "@/app/api/v1/integrations/route"
import { POST as issueInvoiceRoute } from "@/app/api/v1/invoices/[invoiceId]/issue/route"
import { PATCH as patchInvoiceRoute } from "@/app/api/v1/invoices/[invoiceId]/route"
import { GET as listInvoicesRoute, POST as createInvoiceRoute } from "@/app/api/v1/invoices/route"
import { PATCH as updateTemplateRoute } from "@/app/api/v1/notification-templates/[templateId]/route"
import { POST as testTemplateRoute } from "@/app/api/v1/notification-templates/[templateId]/test/route"
import { GET as listTemplatesRoute } from "@/app/api/v1/notification-templates/route"
import { GET as getQuoteRoute } from "@/app/api/v1/quotes/[quoteId]/route"
import { POST as issueQuoteVersionRoute } from "@/app/api/v1/quotes/[quoteId]/versions/[versionId]/issue/route"
import { POST as createQuoteVersionRoute } from "@/app/api/v1/quotes/[quoteId]/versions/route"
import { POST as createQuoteRoute } from "@/app/api/v1/quotes/route"
import { PATCH as updateRateRuleRoute } from "@/app/api/v1/rate-rules/[ruleId]/route"
import { POST as previewRateRuleRoute } from "@/app/api/v1/rate-rules/preview/route"
import {
  GET as listRateRulesRoute,
  POST as createRateRuleRoute,
} from "@/app/api/v1/rate-rules/route"
import { GET as downloadReportExportRoute } from "@/app/api/v1/reports/exports/[exportId]/download/route"
import { GET as getReportExportRoute } from "@/app/api/v1/reports/exports/[exportId]/route"
import {
  GET as listReportExportsRoute,
  POST as createReportExportRoute,
} from "@/app/api/v1/reports/exports/route"
import { GET as financeReportRoute } from "@/app/api/v1/reports/finance/route"
import { GET as operationsReportRoute } from "@/app/api/v1/reports/operations/route"
import { PATCH as updateServiceAreaRoute } from "@/app/api/v1/service-areas/[areaId]/route"
import {
  GET as listServiceAreasRoute,
  POST as createServiceAreaRoute,
} from "@/app/api/v1/service-areas/route"
import { POST as carrierWebhookRoute } from "@/app/api/v1/webhooks/carriers/[carrier]/route"
import { getAuth } from "@/server/auth/config"
import { createCommunicationsDeps } from "@/server/composition/communications"
import { createWorkerRuntime } from "@/server/composition/worker"
import { getServerEnv, resetServerEnvCache } from "@/server/config/env"
import { closePgPool, getPgPool } from "@/server/infrastructure/db"
import { disconnectPrismaClient, getPrismaClient } from "@/server/infrastructure/prisma"
import { processQuoteNotificationOutboxEvent } from "@/server/modules/communications/application/use-cases"
import { createCompanyOnboarding } from "@/server/modules/identity/application/use-cases"
import { PrismaIdentityRepository } from "@/server/modules/identity/infrastructure/prisma-identity-repository"

const DEFAULT_ORIGIN = getServerEnv().APP_URL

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
  readonly staffRole?: "none" | "finance" | "operations" | "config_admin"
  readonly companyName?: string
  readonly verified?: boolean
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
      emailVerified: input.verified ?? true,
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
  const sessionToken = decodeURIComponent(
    cookie
      .split(";")
      .map((p) => p.trim())
      .find((p) => p.startsWith("better-auth.session_token="))
      ?.slice("better-auth.session_token=".length)
      .split(".")[0] ?? "",
  )

  await prisma.user.update({
    where: { id: userId },
    data: { twoFactorEnabled: true },
  })
  await prisma.session.updateMany({
    where: { userId, token: sessionToken },
    data: { twoFactorVerifiedAt: new Date() },
  })
  for (const companyId of companyIds) {
    await prisma.staffAssignment.create({
      data: { userId, companyId },
    })
  }
}

describe("R6 admin configuration, templates, integrations, carrier webhooks, and reporting exports", () => {
  const createdUserIds: string[] = []
  const createdCompanyIds: string[] = []
  const createdCarrierIds: string[] = []
  const createdRateRuleIds: string[] = []
  const createdServiceAreaIds: string[] = []
  const createdTemplateIds: string[] = []
  const createdOutboxIds: string[] = []
  const tempDirs: string[] = []
  const originalStorageProvider = process.env.STORAGE_PROVIDER
  const originalLocalStorageDir = process.env.LOCAL_STORAGE_DIR
  const originalCarrierId = process.env.CARRIER_WEBHOOK_CARRIER_ID
  const originalCarrierSecret = process.env.CARRIER_WEBHOOK_SECRET

  afterAll(async () => {
    const prisma = getPrismaClient()
    if (createdServiceAreaIds.length > 0) {
      await prisma.serviceArea.deleteMany({ where: { id: { in: createdServiceAreaIds } } })
    }
    if (createdTemplateIds.length > 0) {
      await prisma.notificationTemplate.deleteMany({ where: { id: { in: createdTemplateIds } } })
    }
    if (createdOutboxIds.length > 0) {
      await prisma.outboxEvent.deleteMany({ where: { id: { in: createdOutboxIds } } })
    }
    if (createdCompanyIds.length > 0) {
      await prisma.reportExport.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
      await prisma.invoice.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
      await prisma.shipment.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
      await prisma.booking.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
      await prisma.quoteRequest.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
      await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } })
    }
    if (createdRateRuleIds.length > 0) {
      await prisma.rateRule.deleteMany({ where: { id: { in: createdRateRuleIds } } })
    }
    if (createdCarrierIds.length > 0) {
      await prisma.carrier.deleteMany({ where: { id: { in: createdCarrierIds } } })
    }
    if (createdUserIds.length > 0) {
      await prisma.reportExport.deleteMany({ where: { requestedById: { in: createdUserIds } } })
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    }

    for (const dir of tempDirs) {
      await rm(dir, { recursive: true, force: true })
    }

    if (originalStorageProvider === undefined) delete process.env.STORAGE_PROVIDER
    else process.env.STORAGE_PROVIDER = originalStorageProvider
    if (originalLocalStorageDir === undefined) delete process.env.LOCAL_STORAGE_DIR
    else process.env.LOCAL_STORAGE_DIR = originalLocalStorageDir
    if (originalCarrierId === undefined) delete process.env.CARRIER_WEBHOOK_CARRIER_ID
    else process.env.CARRIER_WEBHOOK_CARRIER_ID = originalCarrierId
    if (originalCarrierSecret === undefined) delete process.env.CARRIER_WEBHOOK_SECRET
    else process.env.CARRIER_WEBHOOK_SECRET = originalCarrierSecret
    resetServerEnvCache()
    await disconnectPrismaClient()
    await closePgPool()
  })

  it("covers config_admin CRUD/versioning, verified-staff template tests, sanitized integration retry, carrier webhooks, and scoped CSV exports", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "shipswift-r6-int-"))
    tempDirs.push(tempDir)
    process.env.STORAGE_PROVIDER = "local"
    process.env.LOCAL_STORAGE_DIR = tempDir
    process.env.CARRIER_WEBHOOK_SECRET = "r6-carrier-webhook-secret"
    resetServerEnvCache()

    const suffix = randomUUID().slice(0, 8)
    const prisma = getPrismaClient()

    const customer = await createAuthedUser({
      email: `r6-cust-${suffix}@example.com`,
      name: "R6 Customer",
      companyName: `R6 Trading Co ${suffix}`,
    })
    const ops = await createAuthedUser({
      email: `r6-ops-${suffix}@shipswift.example`,
      name: "R6 Ops",
      staffRole: "operations",
    })
    const unverifiedStaff = await createAuthedUser({
      email: `r6-unverified-${suffix}@shipswift.example`,
      name: "Unverified Staff",
      staffRole: "operations",
      verified: false,
    })
    const finance = await createAuthedUser({
      email: `r6-fin-${suffix}@shipswift.example`,
      name: "R6 Finance",
      staffRole: "finance",
    })
    const configAdmin = await createAuthedUser({
      email: `r6-cfg-${suffix}@shipswift.example`,
      name: "R6 Config Admin",
      staffRole: "config_admin",
    })
    const outOfScopeCompany = await createAuthedUser({
      email: `r6-other-${suffix}@example.com`,
      name: "Other Co User",
      companyName: `Other Co ${suffix}`,
    })

    createdUserIds.push(
      customer.userId,
      ops.userId,
      unverifiedStaff.userId,
      finance.userId,
      configAdmin.userId,
      outOfScopeCompany.userId,
    )
    createdCompanyIds.push(customer.companyId!, outOfScopeCompany.companyId!)

    // Config admin without 2FA must fail with 403
    const unverifiedCfgCall = await listRateRulesRoute(
      apiRequest("/api/v1/rate-rules", { cookie: configAdmin.cookie }),
    )
    expect(unverifiedCfgCall.status).toBe(403)

    await grantVerifiedStaffSession(ops.userId, ops.cookie, [customer.companyId!])
    await grantVerifiedStaffSession(finance.userId, finance.cookie, [customer.companyId!])
    await grantVerifiedStaffSession(configAdmin.userId, configAdmin.cookie, [])

    // 1. Carrier CRUD by config_admin + pause check
    const carrierForbidden = await createCarrierRoute(
      apiRequest("/api/v1/carriers", {
        method: "POST",
        cookie: finance.cookie,
        body: { name: "Blocked Carrier", service: "Air freight" },
      }),
    )
    expect(carrierForbidden.status).toBe(403)

    const createCarrierRes = await createCarrierRoute(
      apiRequest("/api/v1/carriers", {
        method: "POST",
        cookie: configAdmin.cookie,
        body: {
          name: `Vanguard Air ${suffix}`,
          service: "Air freight",
          contactEmail: `dispatch-${suffix}@carrier.example`,
        },
      }),
    )
    expect(createCarrierRes.status).toBe(201)
    const carrierId = ((await createCarrierRes.json()) as { data: { id: string } }).data.id
    createdCarrierIds.push(carrierId)
    process.env.CARRIER_WEBHOOK_CARRIER_ID = carrierId
    resetServerEnvCache()

    const pauseCarrierRes = await updateCarrierRoute(
      apiRequest(`/api/v1/carriers/${carrierId}`, {
        method: "PATCH",
        cookie: configAdmin.cookie,
        body: { status: "paused" },
      }),
      { params: Promise.resolve({ carrierId }) },
    )
    expect(pauseCarrierRes.status).toBe(200)
    expect(((await pauseCarrierRes.json()) as { data: { status: string } }).data.status).toBe(
      "paused",
    )

    const getCarrierRes = await getCarrierRoute(
      apiRequest(`/api/v1/carriers/${carrierId}`, { cookie: configAdmin.cookie }),
      { params: Promise.resolve({ carrierId }) },
    )
    expect(getCarrierRes.status).toBe(200)

    // Re-activate carrier
    await updateCarrierRoute(
      apiRequest(`/api/v1/carriers/${carrierId}`, {
        method: "PATCH",
        cookie: configAdmin.cookie,
        body: { status: "active" },
      }),
      { params: Promise.resolve({ carrierId }) },
    )

    // 2. Service Areas CRUD
    const areaRes = await createServiceAreaRoute(
      apiRequest("/api/v1/service-areas", {
        method: "POST",
        cookie: configAdmin.cookie,
        body: {
          code: `R6-AREA-${suffix}`,
          name: "Ningbo to Lagos Corridor",
          originCountry: "China",
          originCity: "ZoneOrigin-" + suffix,
          destinationCountry: "Nigeria",
          destinationCity: "ZoneDest-" + suffix,
          service: "Air freight",
          carrierId,
          leadTimeMinDays: 4,
          leadTimeMaxDays: 7,
          status: "active",
        },
      }),
    )
    expect(areaRes.status).toBe(201)
    const areaId = ((await areaRes.json()) as { data: { id: string } }).data.id
    createdServiceAreaIds.push(areaId)

    const areaPatchRes = await updateServiceAreaRoute(
      apiRequest(`/api/v1/service-areas/${areaId}`, {
        method: "PATCH",
        cookie: configAdmin.cookie,
        body: { leadTimeMaxDays: 8 },
      }),
      { params: Promise.resolve({ areaId }) },
    )
    expect(areaPatchRes.status).toBe(200)
    const listAreaRes = await listServiceAreasRoute(
      apiRequest("/api/v1/service-areas", { cookie: configAdmin.cookie }),
    )
    expect(listAreaRes.status).toBe(200)

    // 3. Create customer quote -> issue v1 -> publish rate rule v2 -> verify issued quote unchanged!
    const quoteCreateRes = await createQuoteRoute(
      apiRequest("/api/v1/quotes", {
        method: "POST",
        cookie: customer.cookie,
        headers: { "idempotency-key": `r6-quote-${suffix}` },
        body: {
          service: "Air freight",
          origin: `ZoneOrigin-${suffix}`,
          destination: `ZoneDest-${suffix}`,
          submitImmediately: true,
          cargo: {
            goodsDescription: "Sensors",
            packageCount: 2,
            grossWeightKg: 50,
            lengthCm: 40,
            widthCm: 40,
            heightCm: 40,
          },
        },
      }),
    )
    expect(quoteCreateRes.status).toBe(201)
    const quoteId = ((await quoteCreateRes.json()) as { data: { id: string } }).data.id

    const qv1Res = await createQuoteVersionRoute(
      apiRequest(`/api/v1/quotes/${quoteId}/versions`, {
        method: "POST",
        cookie: ops.cookie,
        body: {
          currency: "USD",
          validUntil: new Date(Date.now() + 7 * 86_400_000).toISOString(),
          chargeLines: [
            {
              label: "Air Freight",
              category: "freight",
              amountMinor: 50_000,
              estimatedCostMinor: 35_000,
            },
          ],
        },
      }),
      { params: Promise.resolve({ quoteId }) },
    )
    expect(qv1Res.status).toBe(201)
    const qv1Body = (await qv1Res.json()) as {
      data: { id?: string; versions?: { id: string }[] }
    }
    const versionId = qv1Body.data.versions?.[0]?.id ?? qv1Body.data.id!

    const issuedQuoteRes = await issueQuoteVersionRoute(
      apiRequest(`/api/v1/quotes/${quoteId}/versions/${versionId}/issue`, {
        method: "POST",
        cookie: ops.cookie,
      }),
      { params: Promise.resolve({ quoteId, versionId }) },
    )
    expect(issuedQuoteRes.status).toBe(200)

    const rateRuleRes = await createRateRuleRoute(
      apiRequest("/api/v1/rate-rules", {
        method: "POST",
        cookie: configAdmin.cookie,
        body: {
          code: `R6-RR-${suffix}`,
          name: "Test Tariff",
          service: "Air freight",
          originZone: `ZoneOrigin-${suffix}`,
          destinationZone: `ZoneDest-${suffix}`,
          carrierId,
          activateImmediately: true,
          version: {
            currency: "USD",
            baseChargeMinor: 10_000,
            perKgMinor: 500,
            minChargeMinor: 20_000,
            fuelSurchargeBps: 500,
            estimatedMarginBps: 1500,
            effectiveFrom: new Date(Date.now() - 60_000).toISOString(),
          },
        },
      }),
    )
    expect(rateRuleRes.status).toBe(201)
    const ruleId = ((await rateRuleRes.json()) as { data: { id: string } }).data.id
    createdRateRuleIds.push(ruleId)

    // Publish rate rule v2 with higher rates
    const rulePatchRes = await updateRateRuleRoute(
      apiRequest(`/api/v1/rate-rules/${ruleId}`, {
        method: "PATCH",
        cookie: configAdmin.cookie,
        body: {
          activateNewVersion: true,
          newVersion: {
            currency: "USD",
            baseChargeMinor: 30_000,
            perKgMinor: 900,
            minChargeMinor: 40_000,
            fuelSurchargeBps: 1000,
            estimatedMarginBps: 2000,
            effectiveFrom: new Date(Date.now() - 10_000).toISOString(),
          },
        },
      }),
      { params: Promise.resolve({ ruleId }) },
    )
    expect(rulePatchRes.status).toBe(200)

    const scheduledAt = new Date(Date.now() + 86400000).toISOString()
    const scheduled = await updateRateRuleRoute(
      apiRequest("/api/v1/rate-rules/" + ruleId, {
        method: "PATCH",
        cookie: configAdmin.cookie,
        body: {
          activateNewVersion: true,
          newVersion: {
            currency: "USD",
            baseChargeMinor: 40000,
            perKgMinor: 900,
            minChargeMinor: 40000,
            fuelSurchargeBps: 1000,
            estimatedMarginBps: 2000,
            effectiveFrom: scheduledAt,
          },
        },
      }),
      { params: Promise.resolve({ ruleId }) },
    )
    expect(scheduled.status).toBe(200)
    const boundary = await previewRateRuleRoute(
      apiRequest("/api/v1/rate-rules/preview", {
        method: "POST",
        cookie: configAdmin.cookie,
        body: {
          service: "Air freight",
          originZone: "ZoneOrigin-" + suffix,
          destinationZone: "ZoneDest-" + suffix,
          chargeableWeightKg: 50,
          asOf: scheduledAt,
        },
      }),
    )
    expect(await boundary.json()).toMatchObject({ data: { versionNumber: 3 } })
    const previewRes = await previewRateRuleRoute(
      apiRequest("/api/v1/rate-rules/preview", {
        method: "POST",
        cookie: configAdmin.cookie,
        body: {
          service: "Air freight",
          originZone: `ZoneOrigin-${suffix}`,
          destinationZone: `ZoneDest-${suffix}`,
          chargeableWeightKg: 50,
        },
      }),
    )
    expect(previewRes.status).toBe(200)
    const previewBody = (await previewRes.json()) as {
      data: { versionNumber: number; totalCustomerMinor: number }
    }
    expect(previewBody.data.versionNumber).toBe(2)
    expect(previewBody.data.totalCustomerMinor).toBe(82_500)

    const nextQuoteRes = await createQuoteRoute(
      apiRequest("/api/v1/quotes", {
        method: "POST",
        cookie: customer.cookie,
        headers: { "idempotency-key": `r6-next-${suffix}` },
        body: {
          service: "Air freight",
          origin: `ZoneOrigin-${suffix}`,
          destination: `ZoneDest-${suffix}`,
          submitImmediately: true,
          cargo: {
            goodsDescription: "Sensors",
            packageCount: 2,
            grossWeightKg: 50,
            lengthCm: 40,
            widthCm: 40,
            heightCm: 40,
          },
        },
      }),
    )
    expect(nextQuoteRes.status).toBe(201)
    const nextQuoteId = ((await nextQuoteRes.json()) as { data: { id: string } }).data.id

    const rate = await prisma.rateRuleVersion.findFirstOrThrow({
      where: { rateRuleId: ruleId, versionNumber: 2 },
    })
    const saveSuggested = () =>
      createQuoteVersionRoute(
        apiRequest("/api/v1/quotes/" + nextQuoteId + "/versions", {
          method: "POST",
          cookie: ops.cookie,
          body: {
            currency: "USD",
            validUntil: new Date(Date.now() + 86400000).toISOString(),
            rateRuleVersionId: rate.id,
            chargeLines: [
              {
                label: "Air freight",
                category: "freight",
                amountMinor: 82500,
                estimatedCostMinor: 66000,
              },
            ],
          },
        }),
        { params: Promise.resolve({ quoteId: nextQuoteId }) },
      )
    await prisma.serviceArea.update({ where: { id: areaId }, data: { status: "paused" } })
    expect((await saveSuggested()).status).toBe(409)
    await prisma.serviceArea.update({ where: { id: areaId }, data: { status: "active" } })
    expect((await saveSuggested()).status).toBe(201)
    expect(
      await prisma.quoteVersion.count({
        where: { rateRuleVersionId: rate.id, totalAmountMinor: 82500 },
      }),
    ).toBe(1)

    const futureVersion = {
      currency: "USD",
      baseChargeMinor: 50000,
      perKgMinor: 900,
      minChargeMinor: 40000,
      fuelSurchargeBps: 1000,
      estimatedMarginBps: 2000,
      effectiveFrom: new Date(Date.now() + 2 * 86400000).toISOString(),
    }
    for (const body of [
      { newVersion: futureVersion, activateNewVersion: false },
      { publishVersionNumber: 4 },
    ]) {
      const res = await updateRateRuleRoute(
        apiRequest("/api/v1/rate-rules/" + ruleId, {
          method: "PATCH",
          cookie: configAdmin.cookie,
          body,
        }),
        { params: Promise.resolve({ ruleId }) },
      )
      expect(res.status).toBe(200)
    }
    for (const [asOf, versionNumber] of [
      [new Date().toISOString(), 2],
      [scheduledAt, 3],
      [futureVersion.effectiveFrom, 4],
    ] as const) {
      const res = await previewRateRuleRoute(
        apiRequest("/api/v1/rate-rules/preview", {
          method: "POST",
          cookie: configAdmin.cookie,
          body: {
            service: "Air freight",
            originZone: "ZoneOrigin-" + suffix,
            destinationZone: "ZoneDest-" + suffix,
            chargeableWeightKg: 50,
            asOf,
          },
        }),
      )
      expect(await res.json()).toMatchObject({ data: { versionNumber } })
    }
    // Issued quote still has exact snapshotted 50_000!
    const rereadQuoteRes = await getQuoteRoute(
      apiRequest(`/api/v1/quotes/${quoteId}`, { cookie: customer.cookie }),
      { params: Promise.resolve({ quoteId }) },
    )
    const rereadQuote = (await rereadQuoteRes.json()) as {
      data: { versions: { totalAmountMinor: number }[] }
    }
    expect(rereadQuote.data.versions[0]!.totalAmountMinor).toBe(50_000)

    // 4. Notification template versioning + verified staff-only test send
    const seededTemplate = await prisma.notificationTemplate.create({
      data: {
        templateKey: `r6.tpl.${suffix}`,
        name: `R6 Template ${suffix}`,
        channel: "email",
        status: "active",
        activeVersionNumber: 1,
        updatedById: configAdmin.userId,
        versions: {
          create: {
            versionNumber: 1,
            status: "published",
            subjectTemplate: "Hello {{customerName}}",
            bodyTemplate: "Ref {{reference}}",
            variables: ["customerName", "reference"],
            createdById: configAdmin.userId,
            publishedById: configAdmin.userId,
            publishedAt: new Date(),
          },
        },
      },
    })
    createdTemplateIds.push(seededTemplate.id)

    const tplListRes = await listTemplatesRoute(
      apiRequest("/api/v1/notification-templates", { cookie: configAdmin.cookie }),
    )
    expect(tplListRes.status).toBe(200)

    const tplPatchRes = await updateTemplateRoute(
      apiRequest(`/api/v1/notification-templates/${seededTemplate.id}`, {
        method: "PATCH",
        cookie: configAdmin.cookie,
        body: {
          publishDraft: true,
          draft: {
            subjectTemplate: "Updated Ref {{reference}}",
            bodyTemplate: "Status updated for {{customerName}} on {{reference}}",
            changeNote: "R6 revision",
          },
        },
      }),
      { params: Promise.resolve({ templateId: seededTemplate.id }) },
    )
    expect(tplPatchRes.status).toBe(200)
    expect(
      ((await tplPatchRes.json()) as { data: { activeVersionNumber: number } }).data
        .activeVersionNumber,
    ).toBe(2)

    const deps = createCommunicationsDeps()
    const key = "r6.tpl." + suffix
    await prisma.notificationTemplateVersion.create({
      data: {
        templateId: seededTemplate.id,
        versionNumber: 3,
        status: "draft",
        subjectTemplate: "Unpublished",
        bodyTemplate: "Unpublished",
        variables: [],
        createdById: configAdmin.userId,
      },
    })
    expect(await deps.findPublishedTemplate!(key)).toMatchObject({
      subjectTemplate: "Updated Ref {{reference}}",
    })
    const delivered: string[] = []
    await processQuoteNotificationOutboxEvent(
      {
        ...deps,
        async findPublishedTemplate(templateKey) {
          expect(templateKey).toBe("quote.issued")
          return {
            subjectTemplate: "Ready {{quoteReference}}",
            bodyTemplate: "{{origin}} to {{destination}}",
          }
        },
        emailSender: {
          ...deps.emailSender,
          async send(message) {
            delivered.push(message.subject, message.text)
            return deps.emailSender.send(message)
          },
        },
      },
      {
        eventId: randomUUID(),
        eventType: "quotes.notify_quote_issued",
        payload: {
          customerEmail: "r6-cust-" + suffix + "@example.com",
          reference: "Q-1",
          origin: "Ningbo",
          destination: "Lagos",
        },
      },
    )
    expect(delivered).toEqual(["Ready Q-1", "Ningbo to Lagos"])
    // Reject customer & unverified staff recipients
    const customerTestRes = await testTemplateRoute(
      apiRequest(`/api/v1/notification-templates/${seededTemplate.id}/test`, {
        method: "POST",
        cookie: configAdmin.cookie,
        body: {
          recipientEmail: `r6-cust-${suffix}@example.com`,
          variables: { reference: "BK-1", customerName: "Test" },
        },
      }),
      { params: Promise.resolve({ templateId: seededTemplate.id }) },
    )
    expect(customerTestRes.status).toBe(403)

    const unverifiedStaffTestRes = await testTemplateRoute(
      apiRequest(`/api/v1/notification-templates/${seededTemplate.id}/test`, {
        method: "POST",
        cookie: configAdmin.cookie,
        body: {
          recipientEmail: `r6-unverified-${suffix}@shipswift.example`,
          variables: { reference: "BK-1", customerName: "Test" },
        },
      }),
      { params: Promise.resolve({ templateId: seededTemplate.id }) },
    )
    expect(unverifiedStaffTestRes.status).toBe(409)

    const verifiedStaffTestRes = await testTemplateRoute(
      apiRequest(`/api/v1/notification-templates/${seededTemplate.id}/test`, {
        method: "POST",
        cookie: configAdmin.cookie,
        body: {
          recipientEmail: `r6-ops-${suffix}@shipswift.example`,
          variables: { reference: "BK-R6", customerName: "Jordan" },
        },
      }),
      { params: Promise.resolve({ templateId: seededTemplate.id }) },
    )
    expect(verifiedStaffTestRes.status).toBe(200)

    // 5. Integration connections + sanitized events + retry + carrier webhook
    const originalStripeKey = process.env.STRIPE_SECRET_KEY
    const originalStripeWebhook = process.env.STRIPE_WEBHOOK_SECRET
    process.env.STRIPE_SECRET_KEY = "test-partial-configuration"
    delete process.env.STRIPE_WEBHOOK_SECRET
    resetServerEnvCache()
    const integrationsRes = await listIntegrationsRoute(
      apiRequest("/api/v1/integrations", { cookie: configAdmin.cookie }),
    )
    if (originalStripeKey === undefined) delete process.env.STRIPE_SECRET_KEY
    else process.env.STRIPE_SECRET_KEY = originalStripeKey
    if (originalStripeWebhook === undefined) delete process.env.STRIPE_WEBHOOK_SECRET
    else process.env.STRIPE_WEBHOOK_SECRET = originalStripeWebhook
    resetServerEnvCache()
    expect(integrationsRes.status).toBe(200)
    const integrationsList = (
      (await integrationsRes.json()) as { data: { id: string; providerKey: string }[] }
    ).data
    const stripe = integrationsList.find((item) => item.providerKey === "stripe")
    expect(stripe).toMatchObject({ configured: false, healthStatus: "unconfigured" })
    const resendInt = integrationsList.find((item) => item.providerKey === "resend")
    expect(resendInt).toBeDefined()

    const failedOutbox = await prisma.outboxEvent.create({
      data: {
        eventType: "billing.notify_invoice_issued",
        aggregateType: "notification_template",
        aggregateId: seededTemplate.id,
        payload: { apiKey: "secret-should-redact", reference: "BK-REDACT" },
        status: "failed",
        attempts: 1,
        failedAttempts: 1,
        lastError: "Temporary provider timeout",
      },
    })
    createdOutboxIds.push(failedOutbox.id)
    const stripeEvents = await listIntegrationEventsRoute(
      apiRequest("/api/v1/integrations/" + stripe!.id + "/events", { cookie: configAdmin.cookie }),
      { params: Promise.resolve({ integrationId: stripe!.id }) },
    )
    expect(stripeEvents.status).toBe(200)
    expect(await stripeEvents.text()).not.toContain(failedOutbox.id)

    const eventsRes = await listIntegrationEventsRoute(
      apiRequest(`/api/v1/integrations/${resendInt!.id}/events`, { cookie: configAdmin.cookie }),
      { params: Promise.resolve({ integrationId: resendInt!.id }) },
    )
    expect(eventsRes.status).toBe(200)
    const eventsPayload = (await eventsRes.json()) as {
      data: {
        events: { id: string; payloadSummary: Record<string, unknown>; retryable: boolean }[]
      }
    }
    const foundFailed = eventsPayload.data.events.find((e) => e.id === failedOutbox.id)
    expect(foundFailed?.retryable).toBe(true)
    expect(foundFailed?.payloadSummary.apiKey).toBe("[REDACTED]")

    const retry = () =>
      retryIntegrationEventRoute(
        apiRequest(`/api/v1/integrations/${resendInt!.id}/events/${failedOutbox.id}/retry`, {
          method: "POST",
          cookie: configAdmin.cookie,
          body: { reason: "R6 integration test retry" },
        }),
        { params: Promise.resolve({ integrationId: resendInt!.id, eventId: failedOutbox.id }) },
      )
    const results = await Promise.all([retry(), retry()])
    expect(results.map((res) => res.status).sort()).toEqual([200, 409])
    expect(await prisma.outboxEvent.findUnique({ where: { id: failedOutbox.id } })).toMatchObject({
      status: "pending",
      failedAttempts: 0,
    })
    expect(
      await prisma.auditEvent.count({
        where: { resourceId: failedOutbox.id, action: "admin.integration_event_retried" },
      }),
    ).toBe(1)

    // Carrier webhook HMAC + deduplication
    const webhookBody = JSON.stringify({
      externalEventId: `wh-${suffix}`,
      eventType: "carrier.milestone",
      title: "Carrier connection check",
    })
    const badWebhookRes = await carrierWebhookRoute(
      apiRequest("/api/v1/webhooks/carriers/" + carrierId, {
        method: "POST",
        rawBody: webhookBody,
        headers: { "x-carrier-signature": "sha256=invalid" },
      }),
      { params: Promise.resolve({ carrier: carrierId }) },
    )
    expect(badWebhookRes.status).toBe(401)

    const validWebhookSig = createHmac("sha256", "r6-carrier-webhook-secret")
      .update(webhookBody, "utf8")
      .digest("hex")
    const wrongCarrier = await carrierWebhookRoute(
      apiRequest("/api/v1/webhooks/carriers/other", {
        method: "POST",
        rawBody: webhookBody,
        headers: { "x-carrier-signature": "sha256=" + validWebhookSig },
      }),
      { params: Promise.resolve({ carrier: randomUUID() }) },
    )
    expect(wrongCarrier.status).toBe(401)
    const goodWebhookRes = await carrierWebhookRoute(
      apiRequest("/api/v1/webhooks/carriers/" + carrierId, {
        method: "POST",
        rawBody: webhookBody,
        headers: { "x-carrier-signature": `sha256=${validWebhookSig}` },
      }),
      { params: Promise.resolve({ carrier: carrierId }) },
    )
    expect(goodWebhookRes.status).toBe(200)
    expect(
      ((await goodWebhookRes.json()) as { data: { deduplicated: boolean } }).data.deduplicated,
    ).toBe(false)

    const dupWebhookRes = await carrierWebhookRoute(
      apiRequest("/api/v1/webhooks/carriers/" + carrierId, {
        method: "POST",
        rawBody: webhookBody,
        headers: { "x-carrier-signature": `sha256=${validWebhookSig}` },
      }),
      { params: Promise.resolve({ carrier: carrierId }) },
    )
    expect(dupWebhookRes.status).toBe(200)
    expect(
      ((await dupWebhookRes.json()) as { data: { deduplicated: boolean } }).data.deduplicated,
    ).toBe(true)

    // 6. Reports (role + company scope checks) & Worker CSV Export + Private Download
    const invCreateRes = await createInvoiceRoute(
      apiRequest("/api/v1/invoices", {
        method: "POST",
        cookie: finance.cookie,
        body: {
          companyId: customer.companyId!,
          currency: "USD",
          dueDate: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
          lines: [
            {
              description: "Freight Charge",
              kind: "customer_charge",
              quantity: 1,
              unitAmountMinor: 42_000,
            },
            { description: "Adjustment", kind: "credit", quantity: 1, unitAmountMinor: 2000 },
          ],
        },
      }),
    )
    expect(invCreateRes.status).toBe(201)
    const invCreatedPayload = (await invCreateRes.json()) as {
      data: { id: string; lines: Array<{ id: string; kind: string }> }
    }
    const invoiceId = invCreatedPayload.data.id
    const creditLineId = invCreatedPayload.data.lines.find((line) => line.kind === "credit")?.id
    expect(creditLineId).toBeTruthy()

    const blockedIssueRes = await issueInvoiceRoute(
      apiRequest(`/api/v1/invoices/${invoiceId}/issue`, { method: "POST", cookie: finance.cookie }),
      { params: Promise.resolve({ invoiceId }) },
    )
    expect(blockedIssueRes.status).toBe(409)

    const finance2 = await createAuthedUser({
      email: `r6-fin2-${suffix}@shipswift.example`,
      name: "R6 Finance Approver",
      staffRole: "finance",
    })
    createdUserIds.push(finance2.userId)
    await grantVerifiedStaffSession(finance2.userId, finance2.cookie, [customer.companyId!])

    const approveCreditRes = await patchInvoiceRoute(
      apiRequest(`/api/v1/invoices/${invoiceId}`, {
        method: "PATCH",
        cookie: finance2.cookie,
        body: { approveAdjustmentLineId: creditLineId },
      }),
      { params: Promise.resolve({ invoiceId }) },
    )
    expect(approveCreditRes.status).toBe(200)

    const issueRes = await issueInvoiceRoute(
      apiRequest(`/api/v1/invoices/${invoiceId}/issue`, { method: "POST", cookie: finance.cookie }),
      { params: Promise.resolve({ invoiceId }) },
    )
    expect(issueRes.status).toBe(200)

    await prisma.invoice.create({
      data: {
        companyId: customer.companyId!,
        invoiceNumber: "DRAFT-" + suffix,
        createdById: finance.userId,
        dueDate: new Date(),
        totalMinor: 10000,
        status: "draft",
      },
    })
    // Ops report allowed for ops, rejected for finance and out-of-scope company
    const opsAllowedRes = await operationsReportRoute(
      apiRequest("/api/v1/reports/operations", { cookie: ops.cookie }),
    )
    expect(opsAllowedRes.status).toBe(200)
    expect(await opsAllowedRes.json()).toMatchObject({
      data: {
        summary: {
          quoteRequestsTotal: 2,
          quotesIssuedCount: 1,
          medianRequestToOfferHours: expect.any(Number),
          outstandingQuotes: [{ ageHours: expect.any(Number) }],
        },
      },
    })

    const opsWrongRoleRes = await operationsReportRoute(
      apiRequest("/api/v1/reports/operations", { cookie: finance.cookie }),
    )
    expect(opsWrongRoleRes.status).toBe(403)

    const opsOutOfScopeRes = await operationsReportRoute(
      apiRequest(`/api/v1/reports/operations?companyId=${outOfScopeCompany.companyId}`, {
        cookie: ops.cookie,
      }),
    )
    expect(opsOutOfScopeRes.status).toBe(403)

    // Finance report allowed for finance, rejected for ops
    const finAllowedRes = await financeReportRoute(
      apiRequest("/api/v1/reports/finance", { cookie: finance.cookie }),
    )
    expect(finAllowedRes.status).toBe(200)
    const finReportData = (
      (await finAllowedRes.json()) as {
        data: { byCurrency: { currency: string; netInvoicedMinor: number }[] }
      }
    ).data
    expect(finReportData.byCurrency).toMatchObject([
      {
        currency: "USD",
        invoiceCount: 1,
        totalInvoicedMinor: 42000,
        totalCreditedMinor: 2000,
        netInvoicedMinor: 40000,
        outstandingMinor: 40000,
      },
    ])

    const finWrongRoleRes = await financeReportRoute(
      apiRequest("/api/v1/reports/finance", { cookie: ops.cookie }),
    )
    expect(finWrongRoleRes.status).toBe(403)

    // Request CSV export -> run worker -> verify private download & expiry
    const exportReqRes = await createReportExportRoute(
      apiRequest("/api/v1/reports/exports", {
        method: "POST",
        cookie: finance.cookie,
        body: { reportType: "finance", format: "csv" },
      }),
    )
    expect(exportReqRes.status).toBe(201)
    const exportId = ((await exportReqRes.json()) as { data: { id: string } }).data.id

    const worker = createWorkerRuntime()
    await worker.start()
    try {
      await worker.dispatchPending()
      await worker.waitUntilDrained()
    } finally {
      await worker.stop()
    }

    const exportDetailRes = await getReportExportRoute(
      apiRequest(`/api/v1/reports/exports/${exportId}`, { cookie: finance.cookie }),
      { params: Promise.resolve({ exportId }) },
    )
    expect(exportDetailRes.status).toBe(200)
    const exportDetail = (
      (await exportDetailRes.json()) as {
        data: { status: string; downloadPath: string | null }
      }
    ).data
    expect(exportDetail.status).toBe("completed")
    expect(exportDetail.downloadPath).toContain(exportId)

    // Ops user cannot download a finance export; customer cannot download it either
    const customerDownloadRes = await downloadReportExportRoute(
      apiRequest(`/api/v1/reports/exports/${exportId}/download`, { cookie: customer.cookie }),
      { params: Promise.resolve({ exportId }) },
    )
    expect(customerDownloadRes.status).toBe(403)

    const opsDownloadRes = await downloadReportExportRoute(
      apiRequest(`/api/v1/reports/exports/${exportId}/download`, { cookie: ops.cookie }),
      { params: Promise.resolve({ exportId }) },
    )
    expect(opsDownloadRes.status).toBe(403)

    const financeDownloadRes = await downloadReportExportRoute(
      apiRequest(`/api/v1/reports/exports/${exportId}/download`, { cookie: finance.cookie }),
      { params: Promise.resolve({ exportId }) },
    )
    expect(financeDownloadRes.status).toBe(200)
    expect(financeDownloadRes.headers.get("content-type")).toContain("text/csv")
    expect(await financeDownloadRes.text()).toContain("booking_reference")

    const other = await createAuthedUser({
      email: "other-" + suffix + "@example.com",
      name: "Other Finance",
      staffRole: "finance",
    })
    createdUserIds.push(other.userId)
    await grantVerifiedStaffSession(other.userId, other.cookie, [outOfScopeCompany.companyId!])
    const otherList = await listReportExportsRoute(
      apiRequest("/api/v1/reports/exports?reportType=finance", { cookie: other.cookie }),
    )
    expect(otherList.status).toBe(200)
    expect(await otherList.text()).not.toContain(exportId)
    for (const handler of [getReportExportRoute, downloadReportExportRoute]) {
      expect(
        (
          await handler(
            apiRequest("/api/v1/reports/exports/" + exportId, { cookie: other.cookie }),
            { params: Promise.resolve({ exportId }) },
          )
        ).status,
      ).toBe(403)
    }

    await prisma.staffAssignment.deleteMany({
      where: { userId: finance.userId, companyId: customer.companyId! },
    })
    const revoked = await downloadReportExportRoute(
      apiRequest("/api/v1/reports/exports/" + exportId + "/download", { cookie: finance.cookie }),
      { params: Promise.resolve({ exportId }) },
    )
    expect(revoked.status).toBe(403)
    await prisma.staffAssignment.create({
      data: { userId: finance.userId, companyId: customer.companyId! },
    })
    // Verify expired export returns 409
    await prisma.reportExport.update({
      where: { id: exportId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    })
    const expiredDownloadRes = await downloadReportExportRoute(
      apiRequest(`/api/v1/reports/exports/${exportId}/download`, { cookie: finance.cookie }),
      { params: Promise.resolve({ exportId }) },
    )
    expect(expiredDownloadRes.status).toBe(409)

    // Also ensure paginated list routes return { data, page: { nextCursor } }
    const exportsListRes = await listReportExportsRoute(
      apiRequest("/api/v1/reports/exports?reportType=finance", { cookie: finance.cookie }),
    )
    expect(exportsListRes.status).toBe(200)
    const exportsListJson = (await exportsListRes.json()) as {
      data: unknown[]
      page: { nextCursor: string | null }
    }
    expect(exportsListJson.page).toBeDefined()

    const [rulesListRes, areasListRes, templatesListRes] = await Promise.all([
      listRateRulesRoute(apiRequest("/api/v1/rate-rules", { cookie: configAdmin.cookie })),
      listServiceAreasRoute(apiRequest("/api/v1/service-areas", { cookie: configAdmin.cookie })),
      listTemplatesRoute(
        apiRequest("/api/v1/notification-templates", { cookie: configAdmin.cookie }),
      ),
    ])
    for (const res of [rulesListRes, areasListRes, templatesListRes]) {
      expect(res.status).toBe(200)
      const json = (await res.json()) as { data: unknown[]; page: { nextCursor: string | null } }
      expect(Array.isArray(json.data)).toBe(true)
      expect("nextCursor" in json.page).toBe(true)
    }

    const carriersListRes = await listCarriersRoute(
      apiRequest("/api/v1/carriers", { cookie: configAdmin.cookie }),
    )
    expect(carriersListRes.status).toBe(200)
    void getPgPool
    void listInvoicesRoute
  }, 60_000)
})
