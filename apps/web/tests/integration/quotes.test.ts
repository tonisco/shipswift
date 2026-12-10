import { createHmac } from "node:crypto"

import { afterAll, describe, expect, it } from "vitest"

import { POST as claimGuestQuoteRoute } from "@/app/api/v1/public/quote-requests/claim/route"
import { POST as submitPublicQuoteRoute } from "@/app/api/v1/public/quote-requests/route"
import { POST as acceptQuoteRoute } from "@/app/api/v1/quotes/[quoteId]/accept/route"
import { GET as getQuoteRoute, PATCH as patchQuoteRoute } from "@/app/api/v1/quotes/[quoteId]/route"
import { POST as issueQuoteVersionRoute } from "@/app/api/v1/quotes/[quoteId]/versions/[versionId]/issue/route"
import { PATCH as patchQuoteVersionRoute } from "@/app/api/v1/quotes/[quoteId]/versions/[versionId]/route"
import { POST as createQuoteVersionRoute } from "@/app/api/v1/quotes/[quoteId]/versions/route"
import { GET as listQuotesRoute, POST as createQuoteRoute } from "@/app/api/v1/quotes/route"
import { getAuth } from "@/server/auth/config"
import { createWorkerRuntime } from "@/server/composition/worker"
import { closePgPool } from "@/server/infrastructure/db"
import { disconnectPrismaClient, getPrismaClient } from "@/server/infrastructure/prisma"
import { createCompanyOnboarding } from "@/server/modules/identity/application/use-cases"
import type { ActorSessionContext } from "@/server/modules/identity/domain/access"
import { PrismaIdentityRepository } from "@/server/modules/identity/infrastructure/prisma-identity-repository"

function makeOnboardingActor(input: {
  readonly userId: string
  readonly email: string
  readonly name: string
  readonly sessionId: string
}): ActorSessionContext {
  return {
    userId: input.userId,
    email: input.email,
    name: input.name,
    emailVerified: true,
    twoFactorEnabled: false,
    staffRole: "none",
    sessionId: input.sessionId,
    sessionTwoFactorVerifiedAt: null,
    deletedAt: null,
    memberships: [],
    staffAssignedCompanyIds: [],
    activeCompanyId: null,
  }
}

afterAll(async () => {
  await disconnectPrismaClient()
  await closePgPool()
})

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

async function signUpAndCreateSession(input: {
  readonly name: string
  readonly email: string
  readonly password: string
  readonly emailVerified: boolean
}): Promise<{ userId: string; cookie: string }> {
  const auth = getAuth()
  const prisma = getPrismaClient()
  const res = await auth.api.signUpEmail({
    asResponse: true,
    body: {
      name: input.name,
      email: input.email,
      password: input.password,
    },
  })
  const cookie = extractCookieHeader(res.headers)
  const payload = (await res.json()) as { user: { id: string } }
  if (input.emailVerified) {
    await prisma.user.update({
      where: { id: payload.user.id },
      data: { emailVerified: true },
    })
  }
  return { userId: payload.user.id, cookie }
}

async function enrollAndVerifyStaffTotp(cookie: string, password: string): Promise<string> {
  const auth = getAuth()
  const enableRes = await auth.api.enableTwoFactor({
    asResponse: true,
    headers: new Headers({ cookie }),
    body: { password, issuer: "ShipSwift Test" },
  })
  const enableData = (await enableRes.json()) as { totpURI: string }
  const verifyRes = await auth.api.verifyTOTP({
    asResponse: true,
    headers: new Headers({ cookie }),
    body: { code: generateTotpFromUri(enableData.totpURI), trustDevice: false },
  })
  const updatedCookie = extractCookieHeader(verifyRes.headers)
  return updatedCookie || cookie
}

describe("R2 quotes, guest claims, versioned pricing, and idempotent booking integration", () => {
  it("supports public quote submission, verified-email single-use claim, cross-company isolation, and customer redaction", async () => {
    const prisma = getPrismaClient()
    const identityRepo = new PrismaIdentityRepository()
    const suffix = Date.now()

    const unverified = await signUpAndCreateSession({
      name: "Unverified Customer",
      email: `r2-unverified-${suffix}@shipswift.example`,
      password: "Password123!",
      emailVerified: false,
    })
    const verifiedA = await signUpAndCreateSession({
      name: "Customer A",
      email: `r2-cust-a-${suffix}@shipswift.example`,
      password: "Password123!",
      emailVerified: true,
    })
    const verifiedB = await signUpAndCreateSession({
      name: "Customer B",
      email: `r2-cust-b-${suffix}@shipswift.example`,
      password: "Password123!",
      emailVerified: true,
    })
    const opsUser = await signUpAndCreateSession({
      name: "Ops R2",
      email: `r2-ops-${suffix}@shipswift.example`,
      password: "Password123!",
      emailVerified: true,
    })

    let companyAId = ""
    let companyBId = ""
    let quoteId = ""

    try {
      const companyA = await createCompanyOnboarding(
        identityRepo,
        makeOnboardingActor({
          userId: verifiedA.userId,
          email: `r2-cust-a-${suffix}@shipswift.example`,
          name: "Customer A",
          sessionId: `sess-r2-a-${suffix}`,
        }),
        {
          name: `R2 Company A ${suffix}`,
          country: "United Kingdom",
          defaultService: "Ocean freight",
          requestId: "r2-setup-a",
        },
      )
      companyAId = companyA.id

      const companyB = await createCompanyOnboarding(
        identityRepo,
        makeOnboardingActor({
          userId: verifiedB.userId,
          email: `r2-cust-b-${suffix}@shipswift.example`,
          name: "Customer B",
          sessionId: `sess-r2-b-${suffix}`,
        }),
        {
          name: `R2 Company B ${suffix}`,
          country: "Netherlands",
          defaultService: "Air freight",
          requestId: "r2-setup-b",
        },
      )
      companyBId = companyB.id

      await prisma.user.update({
        where: { id: opsUser.userId },
        data: { staffRole: "operations" },
      })
      await prisma.staffAssignment.create({
        data: {
          userId: opsUser.userId,
          companyId: companyAId,
        },
      })

      // 1. Public quote request submission
      const pubRes = await submitPublicQuoteRoute(
        new Request("http://localhost:3000/api/v1/public/quote-requests", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            guestName: "Customer A",
            guestEmail: `r2-cust-a-${suffix}@shipswift.example`,
            guestCompanyName: `R2 Company A ${suffix}`,
            origin: "Felixstowe, UK",
            destination: "Rotterdam, NL",
            service: "Ocean freight",
            cargo: {
              goodsDescription: "Glassware pallets",
              packageCount: 8,
              grossWeightKg: 950,
              lengthCm: 120,
              widthCm: 100,
              heightCm: 100,
            },
          }),
        }),
      )
      expect(pubRes.status).toBe(201)
      const pubJson = (await pubRes.json()) as {
        data: { quoteId: string; reference: string; claimToken: string }
      }
      quoteId = pubJson.data.quoteId

      // 2. Unverified account cannot claim guest quote
      const unverifiedClaimRes = await claimGuestQuoteRoute(
        new Request("http://localhost:3000/api/v1/public/quote-requests/claim", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: unverified.cookie,
          },
          body: JSON.stringify({ claimToken: pubJson.data.claimToken }),
        }),
      )
      expect(unverifiedClaimRes.status).toBe(403)

      // 2b. Verified user with DIFFERENT email than quote's guestEmail cannot claim the token
      const wrongEmailClaimRes = await claimGuestQuoteRoute(
        new Request("http://localhost:3000/api/v1/public/quote-requests/claim", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: verifiedB.cookie,
          },
          body: JSON.stringify({ claimToken: pubJson.data.claimToken }),
        }),
      )
      expect(wrongEmailClaimRes.status).toBe(403)

      // 3. Verified Company A user claims successfully once
      const claimRes = await claimGuestQuoteRoute(
        new Request("http://localhost:3000/api/v1/public/quote-requests/claim", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: verifiedA.cookie,
          },
          body: JSON.stringify({ claimToken: pubJson.data.claimToken }),
        }),
      )
      expect(claimRes.status).toBe(200)

      // 4. Second claim attempt with same token fails (single-use token cleared upon claim)
      const secondClaimRes = await claimGuestQuoteRoute(
        new Request("http://localhost:3000/api/v1/public/quote-requests/claim", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: verifiedA.cookie,
          },
          body: JSON.stringify({ claimToken: pubJson.data.claimToken }),
        }),
      )
      expect(secondClaimRes.status).toBe(404)

      // 5. Cross-company isolation: Company B cannot read Company A quote
      const crossReadRes = await getQuoteRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}`, {
          headers: { cookie: verifiedB.cookie },
        }),
        { params: Promise.resolve({ quoteId }) },
      )
      expect(crossReadRes.status).toBe(403)

      // 6. Staff without verified 2FA session cannot access quotes or pricing
      const unassuredListRes = await listQuotesRoute(
        new Request("http://localhost:3000/api/v1/quotes", {
          headers: { cookie: opsUser.cookie },
        }),
      )
      expect(unassuredListRes.status).toBe(403)

      // 7. Ops with verified TOTP creates and issues quote version with carrier costs + internal note
      const assuredOpsCookie = await enrollAndVerifyStaffTotp(opsUser.cookie, "Password123!")

      const createVerRes = await createQuoteVersionRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/versions`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: assuredOpsCookie,
          },
          body: JSON.stringify({
            currency: "GBP",
            validUntil: new Date(Date.now() + 7 * 86_400_000).toISOString(),
            customerNote: "Standard sailing schedule.",
            internalNote: "Internal carrier buy rate ref #771",
            chargeLines: [
              {
                label: "Ocean freight",
                category: "freight",
                amountMinor: 165_000,
                estimatedCostMinor: 120_000,
              },
            ],
          }),
        }),
        { params: Promise.resolve({ quoteId }) },
      )
      expect(createVerRes.status).toBe(201)
      const versionJson = (await createVerRes.json()) as { data: { id: string } }

      const issueRes = await issueQuoteVersionRoute(
        new Request(
          `http://localhost:3000/api/v1/quotes/${quoteId}/versions/${versionJson.data.id}/issue`,
          {
            method: "POST",
            headers: { cookie: assuredOpsCookie },
          },
        ),
        { params: Promise.resolve({ quoteId, versionId: versionJson.data.id }) },
      )
      expect(issueRes.status).toBe(200)

      // 8. Customer reads quote and receives redacted offer (no carrier cost or internalNote)
      const custReadRes = await getQuoteRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}`, {
          headers: { cookie: verifiedA.cookie },
        }),
        { params: Promise.resolve({ quoteId }) },
      )
      expect(custReadRes.status).toBe(200)
      const custQuote = (await custReadRes.json()) as {
        data: {
          status: string
          versions: Array<{
            totalAmountMinor: number
            estimatedCarrierCostMinor?: number
            internalNote?: string
            chargeLines: Array<{ estimatedCostMinor?: number }>
          }>
        }
      }
      expect(custQuote.data.status).toBe("quoted")
      expect(custQuote.data.versions[0]?.totalAmountMinor).toBe(165_000)
      expect(custQuote.data.versions[0]?.estimatedCarrierCostMinor).toBeUndefined()
      expect(custQuote.data.versions[0]?.internalNote).toBeUndefined()
      expect(custQuote.data.versions[0]?.chargeLines[0]?.estimatedCostMinor).toBeUndefined()
    } finally {
      if (quoteId) {
        await prisma.quoteRequest.deleteMany({ where: { id: quoteId } })
      }
      await prisma.outboxEvent.deleteMany({
        where: { aggregateId: quoteId || undefined },
      })
      for (const cid of [companyAId, companyBId]) {
        if (cid) {
          await prisma.company.deleteMany({ where: { id: cid } })
        }
      }
      await prisma.user.deleteMany({
        where: {
          id: {
            in: [unverified.userId, verifiedA.userId, verifiedB.userId, opsUser.userId],
          },
        },
      })
    }
  })

  it("enforces draft lock, version immutability, superseding, expiry guard, and concurrent/idempotent acceptance + worker dispatch", async () => {
    const prisma = getPrismaClient()
    const identityRepo = new PrismaIdentityRepository()
    const suffix = Date.now() + 101

    const cust = await signUpAndCreateSession({
      name: "Concurrency Customer",
      email: `r2-conc-cust-${suffix}@shipswift.example`,
      password: "Password123!",
      emailVerified: true,
    })
    const ops = await signUpAndCreateSession({
      name: "Concurrency Ops",
      email: `r2-conc-ops-${suffix}@shipswift.example`,
      password: "Password123!",
      emailVerified: true,
    })

    let companyId = ""
    let quoteId = ""

    try {
      const company = await createCompanyOnboarding(
        identityRepo,
        makeOnboardingActor({
          userId: cust.userId,
          email: `r2-conc-cust-${suffix}@shipswift.example`,
          name: "Concurrency Customer",
          sessionId: `sess-r2-conc-${suffix}`,
        }),
        {
          name: `R2 Conc Freight ${suffix}`,
          country: "United Kingdom",
          defaultService: "Air freight",
          requestId: "r2-conc-setup",
        },
      )
      companyId = company.id

      await prisma.user.update({
        where: { id: ops.userId },
        data: { staffRole: "operations" },
      })
      await prisma.staffAssignment.create({
        data: { userId: ops.userId, companyId },
      })
      const assuredOpsCookie = await enrollAndVerifyStaffTotp(ops.cookie, "Password123!")

      // 1. Concurrent identical POST /api/v1/quotes creates strictly 1 draft quote, and ops cannot price unsubmitted drafts
      const createKey = `create-dup-${suffix}`
      const createPayload = JSON.stringify({
        origin: "Accra, GH",
        destination: "London, UK",
        service: "Air freight",
        submitImmediately: false,
        cargo: {
          goodsDescription: "Fresh cocoa samples",
          packageCount: 4,
          grossWeightKg: 120,
          lengthCm: 60,
          widthCm: 50,
          heightCm: 40,
        },
      })
      const [createResA, createResB] = await Promise.all([
        createQuoteRoute(
          new Request("http://localhost:3000/api/v1/quotes", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "idempotency-key": createKey,
              cookie: cust.cookie,
            },
            body: createPayload,
          }),
        ),
        createQuoteRoute(
          new Request("http://localhost:3000/api/v1/quotes", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "idempotency-key": createKey,
              cookie: cust.cookie,
            },
            body: createPayload,
          }),
        ),
      ])
      expect([createResA.status, createResB.status].sort()).toEqual([200, 201])
      const createdBodyA = (await createResA.json()) as { data: { id: string } }
      const createdBodyB = (await createResB.json()) as { data: { id: string } }
      expect(createdBodyA.data.id).toBe(createdBodyB.data.id)
      quoteId = createdBodyA.data.id
      expect(await prisma.quoteRequest.count({ where: { companyId } })).toBe(1)

      // Operations cannot create pricing versions while customer quote is still unsubmitted draft
      const priceDraftRes = await createQuoteVersionRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/versions`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: assuredOpsCookie },
          body: JSON.stringify({
            currency: "USD",
            validUntil: new Date(Date.now() + 86_400_000).toISOString(),
            chargeLines: [
              {
                label: "Premature offer",
                category: "freight",
                amountMinor: 100_000,
                estimatedCostMinor: 80_000,
              },
            ],
          }),
        }),
        { params: Promise.resolve({ quoteId }) },
      )
      expect(priceDraftRes.status).toBe(409)

      const patchDraftRes = await patchQuoteRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}`, {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            "idempotency-key": `r2-submit-draft-${suffix}`,
            cookie: cust.cookie,
          },
          body: JSON.stringify({
            destination: "Manchester, UK",
            submit: true,
          }),
        }),
        { params: Promise.resolve({ quoteId }) },
      )
      expect(patchDraftRes.status).toBe(200)

      // 2. Submitted quote cannot be modified in place by customer
      const patchSubmittedRes = await patchQuoteRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}`, {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            "idempotency-key": `r2-submit-draft-${suffix}`,
            cookie: cust.cookie,
          },
          body: JSON.stringify({ destination: "Birmingham, UK" }),
        }),
        { params: Promise.resolve({ quoteId }) },
      )
      expect(patchSubmittedRes.status).toBe(409)

      // 3. Create & issue v1, verify v1 cannot be mutated afterward
      const v1Res = await createQuoteVersionRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/versions`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: assuredOpsCookie },
          body: JSON.stringify({
            currency: "USD",
            validUntil: new Date(Date.now() + 86_400_000).toISOString(),
            chargeLines: [
              {
                label: "Air charter",
                category: "freight",
                amountMinor: 210_000,
                estimatedCostMinor: 160_000,
              },
            ],
          }),
        }),
        { params: Promise.resolve({ quoteId }) },
      )
      const v1Id = ((await v1Res.json()) as { data: { id: string } }).data.id

      await issueQuoteVersionRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/versions/${v1Id}/issue`, {
          method: "POST",
          headers: { cookie: assuredOpsCookie },
        }),
        { params: Promise.resolve({ quoteId, versionId: v1Id }) },
      )

      const mutateV1Res = await patchQuoteVersionRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/versions/${v1Id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json", cookie: assuredOpsCookie },
          body: JSON.stringify({ customerNote: "Tamper" }),
        }),
        { params: Promise.resolve({ quoteId, versionId: v1Id }) },
      )
      expect(mutateV1Res.status).toBe(409)

      // 4. Issue v2 -> supersedes v1; accepting superseded v1 fails with 409
      const v2Res = await createQuoteVersionRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/versions`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: assuredOpsCookie },
          body: JSON.stringify({
            currency: "USD",
            validUntil: new Date(Date.now() + 3 * 86_400_000).toISOString(),
            chargeLines: [
              {
                label: "Air freight revised",
                category: "freight",
                amountMinor: 195_000,
                estimatedCostMinor: 150_000,
              },
            ],
          }),
        }),
        { params: Promise.resolve({ quoteId }) },
      )
      const v2Id = ((await v2Res.json()) as { data: { id: string } }).data.id

      await issueQuoteVersionRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/versions/${v2Id}/issue`, {
          method: "POST",
          headers: { cookie: assuredOpsCookie },
        }),
        { params: Promise.resolve({ quoteId, versionId: v2Id }) },
      )

      const acceptSupersededRes = await acceptQuoteRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/accept`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": `key-sup-${suffix}`,
            cookie: cust.cookie,
          },
          body: JSON.stringify({ versionId: v1Id }),
        }),
        { params: Promise.resolve({ quoteId }) },
      )
      expect(acceptSupersededRes.status).toBe(409)

      // 5. Missing Idempotency-Key returns 422
      const missingKeyRes = await acceptQuoteRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/accept`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: cust.cookie },
          body: JSON.stringify({ versionId: v2Id }),
        }),
        { params: Promise.resolve({ quoteId }) },
      )
      expect(missingKeyRes.status).toBe(422)

      // 6. Simultaneous accept attempts:
      // 6a) Concurrent identical retries with the SAME Idempotency-Key both succeed with the exact same bookingId
      const identicalKey = `accept-identical-${suffix}`
      const [sameA, sameB] = await Promise.all([
        acceptQuoteRoute(
          new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/accept`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "idempotency-key": identicalKey,
              cookie: cust.cookie,
            },
            body: JSON.stringify({ versionId: v2Id }),
          }),
          { params: Promise.resolve({ quoteId }) },
        ),
        acceptQuoteRoute(
          new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/accept`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "idempotency-key": identicalKey,
              cookie: cust.cookie,
            },
            body: JSON.stringify({ versionId: v2Id }),
          }),
          { params: Promise.resolve({ quoteId }) },
        ),
      ])

      expect([sameA.status, sameB.status].sort()).toEqual([200, 201])
      const sameBodyA = (await sameA.json()) as { data: { bookingId: string; status: string } }
      const sameBodyB = (await sameB.json()) as { data: { bookingId: string; status: string } }
      expect(sameBodyA.data.bookingId).toBe(sameBodyB.data.bookingId)
      expect(sameBodyA.data.status).toBe("awaiting_carrier_confirmation")

      // 6b) Concurrent accept with a DIFFERENT Idempotency-Key conflicts after acceptance
      const differentKeyRes = await acceptQuoteRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/accept`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": `accept-other-${suffix}`,
            cookie: cust.cookie,
          },
          body: JSON.stringify({ versionId: v2Id }),
        }),
        { params: Promise.resolve({ quoteId }) },
      )
      expect(differentKeyRes.status).toBe(409)

      const bookingCount = await prisma.booking.count({ where: { quoteRequestId: quoteId } })
      const acceptanceCount = await prisma.quoteAcceptance.count({
        where: { quoteRequestId: quoteId },
      })
      expect(bookingCount).toBe(1)
      expect(acceptanceCount).toBe(1)

      const winningKey = identicalKey
      const winningBody = sameBodyA

      // 7. Replaying winning Idempotency-Key returns same booking without creating a second one
      const replayRes = await acceptQuoteRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/accept`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": winningKey,
            cookie: cust.cookie,
          },
          body: JSON.stringify({ versionId: v2Id }),
        }),
        { params: Promise.resolve({ quoteId }) },
      )
      expect(replayRes.status).toBe(200)
      const replayBody = (await replayRes.json()) as { data: { bookingId: string } }
      expect(replayBody.data.bookingId).toBe(winningBody.data.bookingId)

      // 8. Reusing Idempotency-Key with mismatched payload fails 409
      const mismatchRes = await acceptQuoteRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/accept`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": winningKey,
            cookie: cust.cookie,
          },
          body: JSON.stringify({ versionId: v1Id }),
        }),
        { params: Promise.resolve({ quoteId }) },
      )
      expect(mismatchRes.status).toBe(409)

      // 9. Expired offer rejection test on a fresh quote
      const expQuote = await prisma.quoteRequest.create({
        data: {
          reference: `QT-EXP-${suffix}`,
          companyId,
          createdById: cust.userId,
          origin: "Tema, GH",
          destination: "Antwerp, BE",
          service: "Ocean freight",
          status: "quoted",
          submittedAt: new Date(),
          versions: {
            create: {
              versionNumber: 1,
              status: "issued",
              currency: "USD",
              totalAmountMinor: 100_000,
              estimatedCarrierCostMinor: 80_000,
              validUntil: new Date(Date.now() - 60_000),
              issuedAt: new Date(Date.now() - 120_000),
              createdById: ops.userId,
              chargeLines: {
                create: {
                  sortOrder: 0,
                  label: "Ocean freight",
                  category: "freight",
                  amountMinor: 100_000,
                  estimatedCostMinor: 80_000,
                },
              },
            },
          },
        },
        include: { versions: true },
      })

      try {
        const expVersionId = expQuote.versions[0]!.id
        const acceptExpiredRes = await acceptQuoteRoute(
          new Request(`http://localhost:3000/api/v1/quotes/${expQuote.id}/accept`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "idempotency-key": `exp-${suffix}`,
              cookie: cust.cookie,
            },
            body: JSON.stringify({ versionId: expVersionId }),
          }),
          { params: Promise.resolve({ quoteId: expQuote.id }) },
        )
        expect(acceptExpiredRes.status).toBe(409)
      } finally {
        await prisma.outboxEvent.deleteMany({ where: { aggregateId: expQuote.id } })
        await prisma.quoteRequest.deleteMany({ where: { id: expQuote.id } })
      }

      // 10. Worker drains quote submission/issue/acceptance notifications
      const createdWorker = createWorkerRuntime()
      await createdWorker.start()
      try {
        await createdWorker.dispatchPending()
        await createdWorker.waitUntilDrained(15_000)
      } finally {
        await createdWorker.stop()
      }
      const quoteEvents = await prisma.outboxEvent.findMany({
        where: { aggregateId: quoteId },
      })
      expect(quoteEvents.length).toBeGreaterThanOrEqual(3)
      for (const evt of quoteEvents) {
        expect(evt.status).toBe("processed")
      }
      const deliveryCount = await prisma.emailDelivery.count({
        where: {
          recipientEmail: {
            in: [`r2-conc-cust-${suffix}@shipswift.example`, "operations@shipswift.example"],
          },
        },
      })
      expect(deliveryCount).toBeGreaterThanOrEqual(1)
    } finally {
      if (quoteId) {
        await prisma.booking.deleteMany({ where: { quoteRequestId: quoteId } })
        await prisma.quoteAcceptance.deleteMany({ where: { quoteRequestId: quoteId } })
        await prisma.quoteRequest.deleteMany({ where: { id: quoteId } })
        await prisma.outboxEvent.deleteMany({ where: { aggregateId: quoteId } })
      }
      await prisma.emailDelivery.deleteMany({
        where: {
          recipientEmail: `r2-conc-cust-${suffix}@shipswift.example`,
        },
      })
      if (companyId) {
        await prisma.company.deleteMany({ where: { id: companyId } })
      }
      await prisma.user.deleteMany({
        where: { id: { in: [cust.userId, ops.userId] } },
      })
    }
  }, 30_000)

  it("paginates GET /api/v1/quotes with cursors and searches across older records", async () => {
    const prisma = getPrismaClient()
    const identityRepo = new PrismaIdentityRepository()
    const suffix = Date.now() + 303
    const cust = await signUpAndCreateSession({
      name: "Pagination Customer",
      email: `r2-page-${suffix}@shipswift.example`,
      password: "Password123!",
      emailVerified: true,
    })

    let companyId = ""
    const createdQuoteIds: string[] = []

    try {
      const company = await createCompanyOnboarding(
        identityRepo,
        makeOnboardingActor({
          userId: cust.userId,
          email: `r2-page-${suffix}@shipswift.example`,
          name: "Pagination Customer",
          sessionId: `sess-r2-page-${suffix}`,
        }),
        {
          name: `R2 Page Co ${suffix}`,
          country: "United Kingdom",
          defaultService: "Ocean freight",
          requestId: "r2-page-setup",
        },
      )
      companyId = company.id

      const baseTime = Date.now() - 60_000
      for (let idx = 0; idx < 5; idx += 1) {
        const created = await prisma.quoteRequest.create({
          data: {
            reference: `QT-PG-${suffix}-${idx}`,
            companyId,
            createdById: cust.userId,
            origin: idx === 0 ? "Tokyo_Unique_Port" : `Origin ${idx}`,
            destination: "Rotterdam, NL",
            service: "Ocean freight",
            status: "submitted",
            submittedAt: new Date(baseTime + idx * 1000),
            createdAt: new Date(baseTime + idx * 1000),
            updatedAt: new Date(baseTime + idx * 1000),
          },
        })
        createdQuoteIds.push(created.id)
      }

      const page1Res = await listQuotesRoute(
        new Request("http://localhost:3000/api/v1/quotes?limit=2", {
          headers: { cookie: cust.cookie },
        }),
      )
      expect(page1Res.status).toBe(200)
      const page1 = (await page1Res.json()) as {
        data: Array<{ reference: string }>
        page: { nextCursor: string | null }
      }
      expect(page1.data).toHaveLength(2)
      expect(page1.data.map((q) => q.reference)).toEqual([`QT-PG-${suffix}-4`, `QT-PG-${suffix}-3`])
      expect(page1.page.nextCursor).toBeTruthy()

      const page2Res = await listQuotesRoute(
        new Request(
          `http://localhost:3000/api/v1/quotes?limit=2&cursor=${encodeURIComponent(page1.page.nextCursor!)}`,
          { headers: { cookie: cust.cookie } },
        ),
      )
      expect(page2Res.status).toBe(200)
      const page2 = (await page2Res.json()) as {
        data: Array<{ reference: string }>
        page: { nextCursor: string | null }
      }
      expect(page2.data.map((q) => q.reference)).toEqual([`QT-PG-${suffix}-2`, `QT-PG-${suffix}-1`])
      expect(page2.page.nextCursor).toBeTruthy()

      const page3Res = await listQuotesRoute(
        new Request(
          `http://localhost:3000/api/v1/quotes?limit=2&cursor=${encodeURIComponent(page2.page.nextCursor!)}`,
          { headers: { cookie: cust.cookie } },
        ),
      )
      expect(page3Res.status).toBe(200)
      const page3 = (await page3Res.json()) as {
        data: Array<{ reference: string }>
        page: { nextCursor: string | null }
      }
      expect(page3.data.map((q) => q.reference)).toEqual([`QT-PG-${suffix}-0`])
      expect(page3.page.nextCursor).toBeNull()

      // Search finds oldest record directly even with limit=2
      const searchRes = await listQuotesRoute(
        new Request("http://localhost:3000/api/v1/quotes?limit=2&q=Tokyo_Unique_Port", {
          headers: { cookie: cust.cookie },
        }),
      )
      expect(searchRes.status).toBe(200)
      const searchPage = (await searchRes.json()) as {
        data: Array<{ reference: string }>
        page: { nextCursor: string | null }
      }
      expect(searchPage.data.map((q) => q.reference)).toEqual([`QT-PG-${suffix}-0`])
      expect(searchPage.page.nextCursor).toBeNull()

      // Invalid cursor returns 422
      const badCursorRes = await listQuotesRoute(
        new Request("http://localhost:3000/api/v1/quotes?cursor=not-a-valid-cursor", {
          headers: { cookie: cust.cookie },
        }),
      )
      expect(badCursorRes.status).toBe(422)
    } finally {
      if (createdQuoteIds.length > 0) {
        await prisma.quoteRequest.deleteMany({ where: { id: { in: createdQuoteIds } } })
      }
      if (companyId) {
        await prisma.company.deleteMany({ where: { id: companyId } })
      }
      await prisma.user.deleteMany({ where: { id: cust.userId } })
    }
  })

  it("notifies active customer admin (never operator creator) when company primaryEmail is null", async () => {
    const prisma = getPrismaClient()
    const suffix = Date.now() + 404
    const custAdminEmail = `r2-cust-admin-${suffix}@shipswift.example`
    const opsCreatorEmail = `r2-ops-creator-${suffix}@shipswift.example`

    const custAdmin = await signUpAndCreateSession({
      name: "Company Admin",
      email: custAdminEmail,
      password: "Password123!",
      emailVerified: true,
    })
    const opsCreator = await signUpAndCreateSession({
      name: "Ops Creator",
      email: opsCreatorEmail,
      password: "Password123!",
      emailVerified: true,
    })

    let companyId = ""
    let quoteId = ""

    try {
      const company = await prisma.company.create({
        data: {
          name: `No Primary Email Logistics ${suffix}`,
          country: "United Kingdom",
          primaryEmail: null,
          memberships: {
            create: {
              userId: custAdmin.userId,
              role: "customer_admin",
              status: "active",
            },
          },
        },
      })
      companyId = company.id

      await prisma.user.update({
        where: { id: opsCreator.userId },
        data: { staffRole: "operations" },
      })
      await prisma.staffAssignment.create({
        data: { userId: opsCreator.userId, companyId },
      })
      const assuredOpsCookie = await enrollAndVerifyStaffTotp(opsCreator.cookie, "Password123!")

      // Operator creates and submits quote on behalf of the customer company
      const createRes = await createQuoteRoute(
        new Request("http://localhost:3000/api/v1/quotes", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": `r2-ops-create-${suffix}`,
            cookie: assuredOpsCookie,
          },
          body: JSON.stringify({
            companyId,
            origin: "Ningbo, CN",
            destination: "Felixstowe, UK",
            service: "Ocean freight",
            submitImmediately: true,
            cargo: {
              goodsDescription: "Lighting fixtures",
              packageCount: 12,
              grossWeightKg: 1400,
              lengthCm: 120,
              widthCm: 100,
              heightCm: 100,
            },
          }),
        }),
      )
      expect(createRes.status).toBe(201)
      quoteId = ((await createRes.json()) as { data: { id: string } }).data.id

      const verRes = await createQuoteVersionRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/versions`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: assuredOpsCookie },
          body: JSON.stringify({
            currency: "GBP",
            validUntil: new Date(Date.now() + 5 * 86_400_000).toISOString(),
            chargeLines: [
              {
                label: "Freight",
                category: "freight",
                amountMinor: 190_000,
                estimatedCostMinor: 140_000,
              },
            ],
          }),
        }),
        { params: Promise.resolve({ quoteId }) },
      )
      expect(verRes.status).toBe(201)
      const versionId = ((await verRes.json()) as { data: { id: string } }).data.id

      const issueRes = await issueQuoteVersionRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/versions/${versionId}/issue`, {
          method: "POST",
          headers: { cookie: assuredOpsCookie },
        }),
        { params: Promise.resolve({ quoteId, versionId }) },
      )
      expect(issueRes.status).toBe(200)

      const issuedEvent = await prisma.outboxEvent.findFirst({
        where: {
          aggregateId: quoteId,
          eventType: "quotes.notify_quote_issued",
        },
        orderBy: { createdAt: "desc" },
      })
      const payload = issuedEvent?.payload as { customerEmail?: string | null } | null
      expect(payload?.customerEmail).toBe(custAdminEmail)
      expect(payload?.customerEmail).not.toBe(opsCreatorEmail)
    } finally {
      if (quoteId) {
        await prisma.quoteRequest.deleteMany({ where: { id: quoteId } })
        await prisma.outboxEvent.deleteMany({ where: { aggregateId: quoteId } })
      }
      if (companyId) {
        await prisma.company.deleteMany({ where: { id: companyId } })
      }
      await prisma.user.deleteMany({
        where: { id: { in: [custAdmin.userId, opsCreator.userId] } },
      })
    }
  })

  it("never emails a former company member when primaryEmail and billingEmail are null", async () => {
    const prisma = getPrismaClient()
    const suffix = Date.now() + 505
    const activeAdminEmail = `r2-active-admin-${suffix}@shipswift.example`
    const formerMemberEmail = `r2-former-member-${suffix}@shipswift.example`
    const opsEmail = `r2-former-ops-${suffix}@shipswift.example`

    const activeAdmin = await signUpAndCreateSession({
      name: "Active Admin",
      email: activeAdminEmail,
      password: "Password123!",
      emailVerified: true,
    })
    const formerMember = await signUpAndCreateSession({
      name: "Former Member",
      email: formerMemberEmail,
      password: "Password123!",
      emailVerified: true,
    })
    const opsUser = await signUpAndCreateSession({
      name: "Ops User",
      email: opsEmail,
      password: "Password123!",
      emailVerified: true,
    })

    let companyId = ""
    let quoteId = ""

    try {
      const company = await prisma.company.create({
        data: {
          name: `Revoked Creator Logistics ${suffix}`,
          country: "United Kingdom",
          primaryEmail: null,
          memberships: {
            create: [
              {
                userId: activeAdmin.userId,
                role: "customer_admin",
                status: "active",
              },
              {
                userId: formerMember.userId,
                role: "customer_member",
                status: "active",
              },
            ],
          },
        },
      })
      companyId = company.id

      // Former member creates and submits the quote while still active.
      const createRes = await createQuoteRoute(
        new Request("http://localhost:3000/api/v1/quotes", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": `r2-former-create-${suffix}`,
            cookie: formerMember.cookie,
          },
          body: JSON.stringify({
            companyId,
            origin: "Busan, KR",
            destination: "Southampton, UK",
            service: "Ocean freight",
            submitImmediately: true,
            cargo: {
              goodsDescription: "Packaging film",
              packageCount: 10,
              grossWeightKg: 950,
              lengthCm: 100,
              widthCm: 100,
              heightCm: 100,
            },
          }),
        }),
      )
      expect(createRes.status).toBe(201)
      quoteId = ((await createRes.json()) as { data: { id: string } }).data.id

      // Membership is removed before operations prices and issues the offer.
      await prisma.companyMembership.updateMany({
        where: { companyId, userId: formerMember.userId },
        data: { status: "removed" },
      })

      await prisma.user.update({
        where: { id: opsUser.userId },
        data: { staffRole: "operations" },
      })
      await prisma.staffAssignment.create({
        data: { userId: opsUser.userId, companyId },
      })
      const assuredOpsCookie = await enrollAndVerifyStaffTotp(opsUser.cookie, "Password123!")

      const verRes = await createQuoteVersionRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/versions`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: assuredOpsCookie },
          body: JSON.stringify({
            currency: "GBP",
            validUntil: new Date(Date.now() + 5 * 86_400_000).toISOString(),
            chargeLines: [
              {
                label: "Freight",
                category: "freight",
                amountMinor: 175_000,
                estimatedCostMinor: 125_000,
              },
            ],
          }),
        }),
        { params: Promise.resolve({ quoteId }) },
      )
      expect(verRes.status).toBe(201)
      const versionId = ((await verRes.json()) as { data: { id: string } }).data.id

      const issueRes = await issueQuoteVersionRoute(
        new Request(`http://localhost:3000/api/v1/quotes/${quoteId}/versions/${versionId}/issue`, {
          method: "POST",
          headers: { cookie: assuredOpsCookie },
        }),
        { params: Promise.resolve({ quoteId, versionId }) },
      )
      expect(issueRes.status).toBe(200)

      const issuedEvent = await prisma.outboxEvent.findFirst({
        where: {
          aggregateId: quoteId,
          eventType: "quotes.notify_quote_issued",
        },
        orderBy: { createdAt: "desc" },
      })
      const payload = issuedEvent?.payload as { customerEmail?: string | null } | null
      expect(payload?.customerEmail).toBe(activeAdminEmail)
      expect(payload?.customerEmail).not.toBe(formerMemberEmail)
    } finally {
      if (quoteId) {
        await prisma.quoteRequest.deleteMany({ where: { id: quoteId } })
        await prisma.outboxEvent.deleteMany({ where: { aggregateId: quoteId } })
      }
      if (companyId) {
        await prisma.company.deleteMany({ where: { id: companyId } })
      }
      await prisma.user.deleteMany({
        where: { id: { in: [activeAdmin.userId, formerMember.userId, opsUser.userId] } },
      })
    }
  }, 15_000)
})
