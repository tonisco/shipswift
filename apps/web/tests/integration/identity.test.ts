import { createHmac } from "node:crypto"

import { afterAll, describe, expect, it } from "vitest"

import {
  GET as getCompanyRoute,
  PATCH as patchCompanyRoute,
} from "@/app/api/v1/companies/[companyId]/route"
import { POST as transferAdminRoute } from "@/app/api/v1/companies/[companyId]/transfer-admin/route"
import { GET as listCustomersRoute } from "@/app/api/v1/customers/route"
import { POST as acceptInviteRoute } from "@/app/api/v1/invitations/accept/route"
import { POST as selfDeletionRoute } from "@/app/api/v1/me/deletion-requests/route"
import { POST as submitInquiryRoute } from "@/app/api/v1/public/inquiries/route"
import { POST as emailWebhookRoute } from "@/app/api/v1/webhooks/email/route"
import { getAuth } from "@/server/auth/config"
import { createWorkerRuntime } from "@/server/composition/worker"
import { getServerEnv, resetServerEnvCache } from "@/server/config/env"
import { closePgPool, getPgPool } from "@/server/infrastructure/db"
import { disconnectPrismaClient, getPrismaClient } from "@/server/infrastructure/prisma"
import { WORKER_QUEUES } from "@/server/jobs/outbox"
import { processInquiryOutboxEmail } from "@/server/modules/communications/application/use-cases"
import { PgCommunicationsRepository } from "@/server/modules/communications/infrastructure/pg-communications-repository"
import {
  createCompanyInvitation,
  createCompanyOnboarding,
} from "@/server/modules/identity/application/use-cases"
import { PrismaIdentityRepository } from "@/server/modules/identity/infrastructure/prisma-identity-repository"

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
    if (idx === -1) {
      continue
    }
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

describe("R1 identity, authorization, inquiries, and 2FA integration", () => {
  it("enforces cross-company isolation, membership revocation, last-admin guard, and sole-admin deletion transfer", async () => {
    const prisma = getPrismaClient()
    const repo = new PrismaIdentityRepository()
    const suffix = Date.now()

    const userA = await prisma.user.create({
      data: {
        id: `test-user-a-${suffix}`,
        name: "Owner A",
        email: `owner-a-${suffix}@shipswift.example`,
        emailVerified: true,
      },
    })
    const userB = await prisma.user.create({
      data: {
        id: `test-user-b-${suffix}`,
        name: "Owner B",
        email: `owner-b-${suffix}@shipswift.example`,
        emailVerified: true,
      },
    })

    const sessionA = await prisma.session.create({
      data: {
        id: `test-sess-a-${suffix}`,
        userId: userA.id,
        token: `tok-a-${suffix}`,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    })

    let companyAId: string | null = null
    let companyBId: string | null = null

    try {
      const companyA = await createCompanyOnboarding(
        repo,
        {
          userId: userA.id,
          email: userA.email,
          name: userA.name,
          emailVerified: true,
          twoFactorEnabled: false,
          staffRole: "none",
          sessionId: sessionA.id,
          sessionTwoFactorVerifiedAt: null,
          deletedAt: null,
          memberships: [],
          staffAssignedCompanyIds: [],
          activeCompanyId: null,
        },
        {
          name: `Company A ${suffix}`,
          country: "United Kingdom",
          requestId: "req-a",
        },
      )
      companyAId = companyA.id

      const companyB = await createCompanyOnboarding(
        repo,
        {
          userId: userB.id,
          email: userB.email,
          name: userB.name,
          emailVerified: true,
          twoFactorEnabled: false,
          staffRole: "none",
          sessionId: `test-sess-b-${suffix}`,
          sessionTwoFactorVerifiedAt: null,
          deletedAt: null,
          memberships: [],
          staffAssignedCompanyIds: [],
          activeCompanyId: null,
        },
        {
          name: `Company B ${suffix}`,
          country: "Nigeria",
          requestId: "req-b",
        },
      )
      companyBId = companyB.id

      // Signed session cookie helper via Better Auth session token? Wait: Better Auth verifies signed cookie;
      // let's create signed session via auth.api.signUpEmail for full HTTP cookie test, AND test direct repo/use-case rules below!
      const signedUpA = await getAuth().api.signUpEmail({
        body: {
          name: "HTTP User A",
          email: `http-a-${suffix}@shipswift.example`,
          password: "Password123!",
        },
        asResponse: true,
      })
      const setCookieA = signedUpA.headers.get("set-cookie") ?? ""
      const cookieHeaderA = setCookieA.split(";")[0] ?? ""
      expect(cookieHeaderA).toContain("better-auth.session_token")

      // Assign HTTP User A as member of Company A ONLY
      const httpUserA = await prisma.user.findUniqueOrThrow({
        where: { email: `http-a-${suffix}@shipswift.example` },
      })
      const memHttpA = await prisma.companyMembership.create({
        data: {
          userId: httpUserA.id,
          companyId: companyA.id,
          role: "customer_admin",
          status: "active",
        },
      })

      // Can read Company A, denied reading/updating Company B
      const resReadA = await getCompanyRoute(
        new Request(`http://localhost:3000/api/v1/companies/${companyA.id}`, {
          headers: { Cookie: cookieHeaderA },
        }),
        { params: Promise.resolve({ companyId: companyA.id }) },
      )
      expect(resReadA.status).toBe(200)

      const resReadB = await getCompanyRoute(
        new Request(`http://localhost:3000/api/v1/companies/${companyB.id}`, {
          headers: { Cookie: cookieHeaderA },
        }),
        { params: Promise.resolve({ companyId: companyB.id }) },
      )
      expect(resReadB.status).toBe(403)

      const resPatchB = await patchCompanyRoute(
        new Request(`http://localhost:3000/api/v1/companies/${companyB.id}`, {
          method: "PATCH",
          headers: {
            Cookie: cookieHeaderA,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ name: "Hijacked" }),
        }),
        { params: Promise.resolve({ companyId: companyB.id }) },
      )
      expect(resPatchB.status).toBe(403)

      // Removing membership revokes access immediately
      await repo.removeCompanyMemberAtomic({
        companyId: companyA.id,
        memberId: memHttpA.id,
        actorId: userA.id,
        requestId: "req-remove-http-a",
      })
      const resAfterRevoke = await getCompanyRoute(
        new Request(`http://localhost:3000/api/v1/companies/${companyA.id}`, {
          headers: { Cookie: cookieHeaderA },
        }),
        { params: Promise.resolve({ companyId: companyA.id }) },
      )
      expect(resAfterRevoke.status).toBe(403)

      // Last-admin protection & atomic transfer + deletion
      await expect(
        repo.leaveCompanyAtomic({
          companyId: companyA.id,
          userId: userA.id,
          requestId: "req-sole-leave",
        }),
      ).rejects.toThrow(/Transfer the company administrator/i)

      const { rawToken } = await createCompanyInvitation(
        repo,
        { sendInvitationEmail: async () => undefined },
        {
          userId: userA.id,
          email: userA.email,
          name: userA.name,
          emailVerified: true,
          twoFactorEnabled: false,
          staffRole: "none",
          sessionId: sessionA.id,
          sessionTwoFactorVerifiedAt: null,
          deletedAt: null,
          memberships: [
            {
              membershipId: "m-owner-a",
              companyId: companyA.id,
              companyName: companyA.name,
              role: "customer_admin",
              status: "active",
            },
          ],
          staffAssignedCompanyIds: [],
          activeCompanyId: companyA.id,
        },
        companyA.id,
        {
          email: httpUserA.email,
          role: "customer_member",
          requestId: "req-inv-http-a",
        },
      )

      // Ensure DB stored only a hash (not rawToken)
      const invRows = await prisma.companyInvitation.findMany({
        where: { companyId: companyA.id, email: httpUserA.email },
      })
      expect(invRows.every((r) => r.tokenHash !== rawToken)).toBe(true)

      // Accept via HTTP route after verifying email on httpUserA
      await prisma.user.update({
        where: { id: httpUserA.id },
        data: { emailVerified: true },
      })
      const acceptRes = await acceptInviteRoute(
        new Request("http://localhost:3000/api/v1/invitations/accept", {
          method: "POST",
          headers: {
            Cookie: cookieHeaderA,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ token: rawToken }),
        }),
      )
      expect(acceptRes.status).toBe(200)

      // Second accept fails cleanly (single-use)
      const replayRes = await acceptInviteRoute(
        new Request("http://localhost:3000/api/v1/invitations/accept", {
          method: "POST",
          headers: {
            Cookie: cookieHeaderA,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ token: rawToken }),
        }),
      )
      expect(replayRes.status).toBe(409)

      // Sole admin deletion blocked before transfer, allowed after transfer with fresh password reverification
      const updatedMembers = await repo.listCompanyMembers(companyA.id)
      const httpMember = updatedMembers.find((m) => m.userId === httpUserA.id)!
      await repo.transferCompanyAdminAtomic({
        companyId: companyA.id,
        fromUserId: userA.id,
        toMemberId: httpMember.id,
        requestId: "req-transfer",
      })

      // httpUserA is now sole admin of Company A; accepting a member invite on Company A must be blocked
      const demoteInvite = await createCompanyInvitation(
        repo,
        { sendInvitationEmail: async () => undefined },
        {
          userId: httpUserA.id,
          email: httpUserA.email,
          name: httpUserA.name,
          emailVerified: true,
          twoFactorEnabled: false,
          staffRole: "none",
          sessionId: "sess-http-a",
          sessionTwoFactorVerifiedAt: null,
          deletedAt: null,
          memberships: [
            {
              membershipId: httpMember.id,
              companyId: companyA.id,
              companyName: companyA.name,
              role: "customer_admin",
              status: "active",
            },
          ],
          staffAssignedCompanyIds: [],
          activeCompanyId: companyA.id,
        },
        companyA.id,
        {
          email: httpUserA.email,
          role: "customer_member",
          requestId: "req-inv-demote-sole-admin",
        },
      )

      const soleAdminDemoteRes = await acceptInviteRoute(
        new Request("http://localhost:3000/api/v1/invitations/accept", {
          method: "POST",
          headers: {
            Cookie: cookieHeaderA,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ token: demoteInvite.rawToken }),
        }),
      )
      expect(soleAdminDemoteRes.status).toBe(409)
      const soleAdminDemoteJson = (await soleAdminDemoteRes.json()) as { error?: { code?: string } }
      expect(soleAdminDemoteJson.error?.code).toBe("last_admin_required")

      // Add a second active member so httpUserA can transfer admin via HTTP endpoint with fresh reverification
      await repo
        .createCompanyWithAdmin({
          userId: userA.id,
          name: `Secondary Co ${suffix}`,
          country: "United Kingdom",
          defaultService: "Ocean freight",
          requestId: "req-sec-co",
        })
        .catch(() => undefined)
      const transferTargetMembership = await prisma.companyMembership.update({
        where: {
          userId_companyId: {
            userId: userA.id,
            companyId: companyA.id,
          },
        },
        data: { role: "customer_member", status: "active" },
      })

      // Missing password/TOTP must fail reverification (403)
      const unverifiedTransferRes = await transferAdminRoute(
        new Request(`http://localhost:3000/api/v1/companies/${companyA.id}/transfer-admin`, {
          method: "POST",
          headers: {
            Cookie: cookieHeaderA,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ toMemberId: transferTargetMembership.id }),
        }),
        { params: Promise.resolve({ companyId: companyA.id }) },
      )
      expect(unverifiedTransferRes.status).toBe(403)

      // Wrong password must fail reverification (403)
      const badPasswordTransferRes = await transferAdminRoute(
        new Request(`http://localhost:3000/api/v1/companies/${companyA.id}/transfer-admin`, {
          method: "POST",
          headers: {
            Cookie: cookieHeaderA,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            toMemberId: transferTargetMembership.id,
            currentPassword: "WrongPassword999!",
          }),
        }),
        { params: Promise.resolve({ companyId: companyA.id }) },
      )
      expect(badPasswordTransferRes.status).toBe(403)

      // Correct password succeeds (200)
      const okTransferRes = await transferAdminRoute(
        new Request(`http://localhost:3000/api/v1/companies/${companyA.id}/transfer-admin`, {
          method: "POST",
          headers: {
            Cookie: cookieHeaderA,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            toMemberId: transferTargetMembership.id,
            currentPassword: "Password123!",
          }),
        }),
        { params: Promise.resolve({ companyId: companyA.id }) },
      )
      expect(okTransferRes.status).toBe(200)

      // Self-deletion HTTP endpoint requires fresh password too
      const unverifiedDeleteRes = await selfDeletionRoute(
        new Request("http://localhost:3000/api/v1/me/deletion-requests", {
          method: "POST",
          headers: {
            Cookie: cookieHeaderA,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            source: "web_settings",
            confirmEmail: httpUserA.email,
          }),
        }),
      )
      expect(unverifiedDeleteRes.status).toBe(403)

      const okDeleteRes = await selfDeletionRoute(
        new Request("http://localhost:3000/api/v1/me/deletion-requests", {
          method: "POST",
          headers: {
            Cookie: cookieHeaderA,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            source: "web_settings",
            confirmEmail: httpUserA.email,
            currentPassword: "Password123!",
          }),
        }),
      )
      expect(okDeleteRes.status).toBe(200)

      const deletedUser = await prisma.user.findUnique({ where: { id: httpUserA.id } })
      expect(deletedUser?.deletedAt).not.toBeNull()
      expect(deletedUser?.email).toContain("deleted+")
    } finally {
      await prisma.company
        .deleteMany({
          where: {
            name: `Secondary Co ${suffix}`,
          },
        })
        .catch(() => undefined)
      await prisma.userPreferences.deleteMany({
        where: {
          userId: { in: [userA.id, userB.id] },
        },
      })
      await prisma.company
        .deleteMany({
          where: {
            id: {
              in: [companyAId, companyBId].filter((id): id is string => Boolean(id)),
            },
          },
        })
        .catch(() => undefined)
      await prisma.user
        .deleteMany({
          where: {
            email: {
              contains: `${suffix}`,
            },
          },
        })
        .catch(() => undefined)
    }
  }, 15_000)

  it("blocks staff API calls until /api/auth/two-factor/verify-totp succeeds and never stamps twoFactorVerifiedAt on failed codes", async () => {
    const prisma = getPrismaClient()
    const auth = getAuth()
    const suffix = Date.now()
    const staffEmail = `staff-gate-${suffix}@shipswift.example`

    const signUpRes = await auth.api.signUpEmail({
      body: {
        name: "Ops Gate User",
        email: staffEmail,
        password: "Password123!",
      },
      asResponse: true,
    })
    const initialCookie = (signUpRes.headers.get("set-cookie") ?? "").split(";")[0] ?? ""
    const staffUser = await prisma.user.findUniqueOrThrow({ where: { email: staffEmail } })
    const company = await prisma.company.create({
      data: {
        name: `Assigned Corp ${suffix}`,
        country: "United Kingdom",
      },
    })

    try {
      await prisma.user.update({
        where: { id: staffUser.id },
        data: {
          staffRole: "operations",
          emailVerified: true,
        },
      })
      await prisma.staffAssignment.create({
        data: { userId: staffUser.id, companyId: company.id },
      })

      // Without 2FA enrolled, staff route fails with 403 mfa_enrollment_required
      const unenrolledRes = await listCustomersRoute(
        new Request("http://localhost:3000/api/v1/customers", {
          headers: { Cookie: initialCookie },
        }),
      )
      expect(unenrolledRes.status).toBe(403)
      const unenrolledJson = (await unenrolledRes.json()) as { error?: { code?: string } }
      expect(unenrolledJson.error?.code).toBe("mfa_enrollment_required")

      // Enable TOTP via real Better Auth endpoint
      const enableRes = await auth.handler(
        new Request("http://localhost:3000/api/auth/two-factor/enable", {
          method: "POST",
          headers: {
            Cookie: initialCookie,
            "Content-Type": "application/json",
            Origin: "http://localhost:3000",
          },
          body: JSON.stringify({ password: "Password123!" }),
        }),
      )
      expect(enableRes.status).toBe(200)
      const enableJson = (await enableRes.json()) as {
        totpURI?: string
        backupCodes?: string[]
      }
      expect(enableJson.totpURI).toBeTruthy()
      expect(enableJson.backupCodes?.length).toBeGreaterThan(0)
      const validCode = generateTotpFromUri(enableJson.totpURI!)
      const invalidCode = validCode === "000000" ? "111111" : "000000"
      const backupCode = enableJson.backupCodes![0]!

      // Wrong TOTP code must NOT stamp twoFactorVerifiedAt and must keep staff API blocked
      const badVerifyRes = await auth.handler(
        new Request("http://localhost:3000/api/auth/two-factor/verify-totp", {
          method: "POST",
          headers: {
            Cookie: initialCookie,
            "Content-Type": "application/json",
            Origin: "http://localhost:3000",
          },
          body: JSON.stringify({ code: invalidCode }),
        }),
      )
      expect(badVerifyRes.ok).toBe(false)

      const sessionsAfterBad = await prisma.session.findMany({ where: { userId: staffUser.id } })
      expect(sessionsAfterBad.every((s) => s.twoFactorVerifiedAt === null)).toBe(true)

      const stillDeniedRes = await listCustomersRoute(
        new Request("http://localhost:3000/api/v1/customers", {
          headers: { Cookie: initialCookie },
        }),
      )
      expect(stillDeniedRes.status).toBe(403)
      const stillDeniedJson = (await stillDeniedRes.json()) as { error?: { code?: string } }
      expect(stillDeniedJson.error?.code).toBe("mfa_enrollment_required")

      // Valid TOTP code stamps twoFactorVerifiedAt on verified session and unlocks staff API
      const okVerifyRes = await auth.handler(
        new Request("http://localhost:3000/api/auth/two-factor/verify-totp", {
          method: "POST",
          headers: {
            Cookie: initialCookie,
            "Content-Type": "application/json",
            Origin: "http://localhost:3000",
          },
          body: JSON.stringify({ code: validCode }),
        }),
      )
      expect(okVerifyRes.status).toBe(200)

      const rotatedCookie =
        (okVerifyRes.headers.get("set-cookie") ?? "").split(";")[0] || initialCookie
      const verifiedSessions = await prisma.session.findMany({
        where: { userId: staffUser.id, twoFactorVerifiedAt: { not: null } },
      })
      expect(verifiedSessions.length).toBeGreaterThanOrEqual(1)

      const allowedRes = await listCustomersRoute(
        new Request("http://localhost:3000/api/v1/customers", {
          headers: { Cookie: rotatedCookie },
        }),
      )
      expect(allowedRes.status).toBe(200)
      const allowedJson = (await allowedRes.json()) as { data?: Array<{ id: string }> }
      expect(allowedJson.data?.some((item) => item.id === company.id)).toBe(true)

      // Fresh sign-in creates a new unverified challenge; verify backup code rejects bad code and accepts valid code
      const secondSignInRes = await auth.handler(
        new Request("http://localhost:3000/api/auth/sign-in/email", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://localhost:3000",
          },
          body: JSON.stringify({ email: staffEmail, password: "Password123!" }),
        }),
      )
      expect(secondSignInRes.status).toBe(200)
      const secondCookie = extractCookieHeader(secondSignInRes.headers)

      const badBackupRes = await auth.handler(
        new Request("http://localhost:3000/api/auth/two-factor/verify-backup-code", {
          method: "POST",
          headers: {
            Cookie: secondCookie,
            "Content-Type": "application/json",
            Origin: "http://localhost:3000",
          },
          body: JSON.stringify({ code: "INVALID-BACKUP-000" }),
        }),
      )
      expect(badBackupRes.ok).toBe(false)

      const deniedSecondRes = await listCustomersRoute(
        new Request("http://localhost:3000/api/v1/customers", {
          headers: { Cookie: secondCookie },
        }),
      )
      expect([401, 403]).toContain(deniedSecondRes.status)

      const okBackupRes = await auth.handler(
        new Request("http://localhost:3000/api/auth/two-factor/verify-backup-code", {
          method: "POST",
          headers: {
            Cookie: secondCookie,
            "Content-Type": "application/json",
            Origin: "http://localhost:3000",
          },
          body: JSON.stringify({ code: backupCode }),
        }),
      )
      expect(okBackupRes.status).toBe(200)
      const backupRotatedCookie = extractCookieHeader(okBackupRes.headers) || secondCookie

      const allowedBackupRes = await listCustomersRoute(
        new Request("http://localhost:3000/api/v1/customers", {
          headers: { Cookie: backupRotatedCookie },
        }),
      )
      expect(allowedBackupRes.status).toBe(200)

      // Fresh TOTP reverification on sensitive self-deletion endpoint rejects wrong TOTP and accepts valid TOTP
      const badTotpDeleteRes = await selfDeletionRoute(
        new Request("http://localhost:3000/api/v1/me/deletion-requests", {
          method: "POST",
          headers: {
            Cookie: backupRotatedCookie,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            source: "web_settings",
            confirmEmail: staffEmail,
            totpCode: invalidCode,
          }),
        }),
      )
      expect(badTotpDeleteRes.status).toBe(403)

      const freshTotp = generateTotpFromUri(enableJson.totpURI!)
      const okTotpDeleteRes = await selfDeletionRoute(
        new Request("http://localhost:3000/api/v1/me/deletion-requests", {
          method: "POST",
          headers: {
            Cookie: backupRotatedCookie,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            source: "web_settings",
            confirmEmail: staffEmail,
            totpCode: freshTotp,
          }),
        }),
      )
      expect(okTotpDeleteRes.status).toBe(200)
    } finally {
      await prisma.accountDeletionRequest
        .deleteMany({ where: { email: staffEmail } })
        .catch(() => undefined)
      await prisma.company.delete({ where: { id: company.id } }).catch(() => undefined)
      await prisma.user.delete({ where: { id: staffUser.id } }).catch(() => undefined)
    }
  }, 15_000)

  it("persists public contact inquiries, routes notifications to OPERATIONS_INBOX_EMAIL, and processes delivery webhooks idempotently", async () => {
    const prisma = getPrismaClient()
    const env = getServerEnv()
    const suffix = Date.now()
    const webhookEventId = `svix-test-${suffix}`
    const externalEmailId = `re-msg-${suffix}`
    const inboxEmail = env.OPERATIONS_INBOX_EMAIL.trim().toLowerCase()

    await prisma.emailSuppression
      .deleteMany({ where: { email: inboxEmail } })
      .catch(() => undefined)

    const res = await submitInquiryRoute(
      new Request("http://localhost:3000/api/v1/public/inquiries", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": `198.51.100.${suffix % 200}`,
        },
        body: JSON.stringify({
          name: "Inquiry Tester",
          email: `inquiry-${suffix}@northstar.example`,
          companyName: "Northstar Test",
          topic: "Ocean freight",
          frequency: "Monthly",
          message: "Need ocean FCL options from Shanghai to London for 20 cartons.",
        }),
      }),
    )

    expect(res.status).toBe(201)
    const body = (await res.json()) as { data: { id: string; status: string } }
    const inquiryId = body.data.id

    const runtime = createWorkerRuntime()
    try {
      await runtime.start()
      await runtime.dispatchPending()
      await runtime.waitUntilDrained()

      const updated = await prisma.publicInquiry.findUnique({ where: { id: inquiryId } })
      expect(updated?.status).toBe("dispatched")

      const deliveries = await prisma.emailDelivery.findMany({
        where: { outboxEventId: updated?.outboxEventId ?? undefined },
      })
      expect(deliveries.length).toBeGreaterThanOrEqual(1)
      expect(deliveries[0]?.status).toBe("accepted")
      expect(deliveries[0]?.recipientEmail).toBe(env.OPERATIONS_INBOX_EMAIL)

      await prisma.emailDelivery.update({
        where: { id: deliveries[0]!.id },
        data: {
          provider: "resend",
          providerAccountId: "resend",
          externalMessageId: externalEmailId,
        },
      })

      const bounceRes = await emailWebhookRoute(
        new Request("http://localhost:3000/api/v1/webhooks/email", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "svix-id": webhookEventId,
          },
          body: JSON.stringify({
            type: "email.bounced",
            data: {
              email_id: externalEmailId,
              bounce: { message: "Mailbox does not exist" },
            },
          }),
        }),
      )
      expect(bounceRes.status).toBe(200)
      const bounceJson = (await bounceRes.json()) as {
        data: { duplicate: boolean; deliveryStatus: string | null }
      }
      expect(bounceJson.data.duplicate).toBe(false)
      expect(bounceJson.data.deliveryStatus).toBe("bounced")

      const bouncedDelivery = await prisma.emailDelivery.findUniqueOrThrow({
        where: { id: deliveries[0]!.id },
      })
      expect(bouncedDelivery.status).toBe("bounced")
      const failedInquiry = await prisma.publicInquiry.findUniqueOrThrow({
        where: { id: inquiryId },
      })
      expect(failedInquiry.status).toBe("failed")

      const replayRes = await emailWebhookRoute(
        new Request("http://localhost:3000/api/v1/webhooks/email", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "svix-id": webhookEventId,
          },
          body: JSON.stringify({
            type: "email.bounced",
            data: { email_id: externalEmailId },
          }),
        }),
      )
      expect(replayRes.status).toBe(200)
      const replayJson = (await replayRes.json()) as { data: { duplicate: boolean } }
      expect(replayJson.data.duplicate).toBe(true)

      // When RESEND_WEBHOOK_SECRET is configured, forged/unsigned webhook requests are rejected with 401
      const previousWebhookSecret = process.env.RESEND_WEBHOOK_SECRET
      const testSecretBase64 = Buffer.from("shipswift-integration-secret", "utf8").toString(
        "base64",
      )
      process.env.RESEND_WEBHOOK_SECRET = `whsec_${testSecretBase64}`
      resetServerEnvCache()
      try {
        const unsignedRes = await emailWebhookRoute(
          new Request("http://localhost:3000/api/v1/webhooks/email", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ type: "email.delivered", data: { email_id: externalEmailId } }),
          }),
        )
        expect(unsignedRes.status).toBe(401)
      } finally {
        if (previousWebhookSecret === undefined) {
          delete process.env.RESEND_WEBHOOK_SECRET
        } else {
          process.env.RESEND_WEBHOOK_SECRET = previousWebhookSecret
        }
        resetServerEnvCache()
      }
    } finally {
      await runtime.stop().catch(() => undefined)
      await prisma.webhookEvent
        .deleteMany({ where: { externalEventId: webhookEventId } })
        .catch(() => undefined)
      const record = await prisma.publicInquiry.findUnique({ where: { id: inquiryId } })
      if (record?.outboxEventId) {
        await getPgPool()
          ?.query(`DELETE FROM pgboss.job WHERE name = $1 AND singleton_key = $2`, [
            WORKER_QUEUES.OUTBOX_DISPATCH,
            record.outboxEventId,
          ])
          .catch(() => undefined)
        await prisma.emailDelivery.deleteMany({ where: { outboxEventId: record.outboxEventId } })
        await prisma.outboxEvent.deleteMany({ where: { id: record.outboxEventId } })
      }
      await prisma.publicInquiry.deleteMany({ where: { id: inquiryId } })
      await prisma.emailSuppression
        .deleteMany({ where: { email: inboxEmail } })
        .catch(() => undefined)
    }
  }, 15_000)

  it("requires fresh authentication time (never session refresh) for passwordless OAuth reauth and locks concurrent admin deletions", async () => {
    const prisma = getPrismaClient()
    const auth = getAuth()
    const repo = new PrismaIdentityRepository()
    const suffix = Date.now()
    const oauthEmail = `oauth-reauth-${suffix}@shipswift.example`
    const coAdminEmail = `co-admin-${suffix}@shipswift.example`

    const signUpOauthRes = await auth.api.signUpEmail({
      body: { name: "OAuth User", email: oauthEmail, password: "Password123!" },
      asResponse: true,
    })
    const oauthCookie = extractCookieHeader(signUpOauthRes.headers)
    const oauthUser = await prisma.user.findUniqueOrThrow({ where: { email: oauthEmail } })

    const coAdminUser = await prisma.user.create({
      data: {
        id: `co-admin-${suffix}`,
        name: "Co Admin",
        email: coAdminEmail,
        emailVerified: true,
      },
    })

    let companyId: string | null = null
    try {
      // Convert oauthUser to a passwordless OAuth account without TOTP
      await prisma.account.deleteMany({ where: { userId: oauthUser.id } })
      await prisma.account.create({
        data: {
          id: `oauth-acct-${suffix}`,
          accountId: `google-${suffix}`,
          providerId: "google",
          userId: oauthUser.id,
        },
      })

      const company = await repo.createCompanyWithAdmin({
        userId: oauthUser.id,
        name: `Concurrent Co ${suffix}`,
        country: "United Kingdom",
        defaultService: "Ocean freight",
        requestId: "req-oauth-co",
      })
      companyId = company.id

      const coAdminMembership = await prisma.companyMembership.create({
        data: {
          userId: coAdminUser.id,
          companyId: company.id,
          role: "customer_admin",
          status: "active",
        },
      })

      // Simulate an old OAuth sign-in whose session was merely refreshed recently
      const session = await prisma.session.findFirstOrThrow({
        where: { userId: oauthUser.id },
      })
      await prisma.session.update({
        where: { id: session.id },
        data: {
          createdAt: new Date(Date.now() - 10 * 60_000),
          updatedAt: new Date(),
        },
      })

      const refreshedSessionTransferRes = await transferAdminRoute(
        new Request(`http://localhost:3000/api/v1/companies/${company.id}/transfer-admin`, {
          method: "POST",
          headers: {
            Cookie: oauthCookie,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ toMemberId: coAdminMembership.id }),
        }),
        { params: Promise.resolve({ companyId: company.id }) },
      )
      expect(refreshedSessionTransferRes.status).toBe(403)
      const refreshedJson = (await refreshedSessionTransferRes.json()) as {
        error?: { code?: string }
      }
      expect(refreshedJson.error?.code).toBe("reauthentication_required")

      // A newly created session (fresh authentication event) succeeds
      await prisma.session.update({
        where: { id: session.id },
        data: { createdAt: new Date() },
      })
      const freshSessionTransferRes = await transferAdminRoute(
        new Request(`http://localhost:3000/api/v1/companies/${company.id}/transfer-admin`, {
          method: "POST",
          headers: {
            Cookie: oauthCookie,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ toMemberId: coAdminMembership.id }),
        }),
        { params: Promise.resolve({ companyId: company.id }) },
      )
      expect(freshSessionTransferRes.status).toBe(200)

      // Restore oauthUser to customer_admin so both are admins, then race concurrent self-deletions
      await prisma.companyMembership.update({
        where: {
          userId_companyId: { userId: oauthUser.id, companyId: company.id },
        },
        data: { role: "customer_admin", status: "active" },
      })

      const results = await Promise.allSettled([
        repo.executeSelfAccountDeletionAtomic({
          userId: oauthUser.id,
          source: "web_settings",
          requestId: "req-race-1",
        }),
        repo.executeSelfAccountDeletionAtomic({
          userId: coAdminUser.id,
          source: "web_settings",
          requestId: "req-race-2",
        }),
      ])

      const fulfilled = results.filter((r) => r.status === "fulfilled")
      const rejected = results.filter((r) => r.status === "rejected")
      expect(fulfilled).toHaveLength(1)
      expect(rejected).toHaveLength(1)

      const remainingAdmins = await prisma.companyMembership.count({
        where: { companyId: company.id, role: "customer_admin", status: "active" },
      })
      expect(remainingAdmins).toBe(1)
    } finally {
      await prisma.accountDeletionRequest
        .deleteMany({ where: { email: { in: [oauthEmail, coAdminEmail] } } })
        .catch(() => undefined)
      if (companyId) {
        await prisma.company.delete({ where: { id: companyId } }).catch(() => undefined)
      }
      await prisma.user
        .deleteMany({ where: { id: { in: [oauthUser.id, coAdminUser.id] } } })
        .catch(() => undefined)
    }
  })

  it("reconciles pre-dispatch bounce webhooks and ignores out-of-order delayed sent callbacks", async () => {
    const prisma = getPrismaClient()
    const commRepo = new PgCommunicationsRepository()
    const suffix = Date.now()
    const preDispatchMsgId = `re-early-${suffix}`
    const earlyBounceEventId = `svix-early-bounce-${suffix}`
    const lateDeliveredEventId = `svix-late-delivered-${suffix}`
    const lateSentEventId = `svix-late-sent-${suffix}`
    const delayedSentEventId = `svix-delayed-sent-${suffix}`
    const deliveredMsgId = `re-delivered-${suffix}`
    const deliveredEventId = `svix-delivered-${suffix}`

    const earlyDeliveryInternalId = `inq-early-${suffix}`
    const deliveredInternalId = `inq-delivered-${suffix}`
    let earlyInquiryId: string | null = null
    let earlyOutboxId: string | null = null
    let deliveredInquiryId: string | null = null
    let deliveredOutboxId: string | null = null

    await prisma.emailSuppression
      .deleteMany({ where: { email: "operations@shipswift.example" } })
      .catch(() => undefined)

    try {
      const earlyCreated = await commRepo.createPublicInquiryWithOutbox({
        name: "Early Bounce",
        email: `early-${suffix}@northstar.example`,
        companyName: "Early Corp",
        topic: "Ocean freight",
        frequency: null,
        message: "Testing bounce webhook before worker persists external_message_id.",
        deliveryInternalMessageId: earlyDeliveryInternalId,
        provider: "resend",
        providerAccountId: "resend",
        recipientEmail: "operations@shipswift.example",
        templateName: "public_inquiry_operations",
        requestId: `req-early-${suffix}`,
      })
      earlyInquiryId = earlyCreated.inquiry.id
      earlyOutboxId = earlyCreated.inquiry.outboxEventId

      // 1. Bounce webhook arrives BEFORE worker saves external_message_id
      const earlyBounceRes = await emailWebhookRoute(
        new Request("http://localhost:3000/api/v1/webhooks/email", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "svix-id": earlyBounceEventId,
          },
          body: JSON.stringify({
            type: "email.bounced",
            data: {
              email_id: preDispatchMsgId,
              bounce: { message: "Hard bounce before worker commit" },
            },
          }),
        }),
      )
      expect(earlyBounceRes.status).toBe(200)

      const deferredWebhook = await prisma.webhookEvent.findUniqueOrThrow({
        where: {
          provider_providerAccountId_externalEventId: {
            provider: "resend",
            providerAccountId: "default",
            externalEventId: earlyBounceEventId,
          },
        },
      })
      expect(deferredWebhook.status).toBe("received")

      // Replay while still deferred returns duplicate: true and keeps status 'received'
      const earlyReplayRes = await emailWebhookRoute(
        new Request("http://localhost:3000/api/v1/webhooks/email", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "svix-id": earlyBounceEventId,
          },
          body: JSON.stringify({
            type: "email.bounced",
            data: { email_id: preDispatchMsgId },
          }),
        }),
      )
      expect(earlyReplayRes.status).toBe(200)
      const earlyReplayJson = (await earlyReplayRes.json()) as { data: { duplicate: boolean } }
      expect(earlyReplayJson.data.duplicate).toBe(true)

      // Worker finishes send() and saves externalMessageId + 'accepted'
      await commRepo.markInquiryDeliveryResult({
        inquiryId: earlyInquiryId,
        deliveryInternalMessageId: earlyDeliveryInternalId,
        inquiryStatus: "dispatched",
        deliveryStatus: "accepted",
        externalMessageId: preDispatchMsgId,
      })

      const reconciledDelivery = await prisma.emailDelivery.findUniqueOrThrow({
        where: { internalMessageId: earlyDeliveryInternalId },
      })
      expect(reconciledDelivery.status).toBe("bounced")
      const reconciledInquiry = await prisma.publicInquiry.findUniqueOrThrow({
        where: { id: earlyInquiryId },
      })
      expect(reconciledInquiry.status).toBe("failed")
      const processedWebhook = await prisma.webhookEvent.findUniqueOrThrow({
        where: { id: deferredWebhook.id },
      })
      expect(processedWebhook.status).toBe("processed")

      // Late email.delivered and email.sent callbacks cannot downgrade 'bounced'
      await emailWebhookRoute(
        new Request("http://localhost:3000/api/v1/webhooks/email", {
          method: "POST",
          headers: { "Content-Type": "application/json", "svix-id": lateDeliveredEventId },
          body: JSON.stringify({ type: "email.delivered", data: { email_id: preDispatchMsgId } }),
        }),
      )
      await emailWebhookRoute(
        new Request("http://localhost:3000/api/v1/webhooks/email", {
          method: "POST",
          headers: { "Content-Type": "application/json", "svix-id": lateSentEventId },
          body: JSON.stringify({ type: "email.sent", data: { email_id: preDispatchMsgId } }),
        }),
      )
      const stillBounced = await prisma.emailDelivery.findUniqueOrThrow({
        where: { internalMessageId: earlyDeliveryInternalId },
      })
      expect(stillBounced.status).toBe("bounced")

      // 2. Delayed email.sent arriving after email.delivered does not downgrade 'delivered' -> 'accepted'
      const deliveredCreated = await commRepo.createPublicInquiryWithOutbox({
        name: "Delivered Order",
        email: `delivered-${suffix}@northstar.example`,
        companyName: "Delivered Corp",
        topic: "Air freight",
        frequency: null,
        message: "Testing delayed email.sent after email.delivered.",
        deliveryInternalMessageId: deliveredInternalId,
        provider: "resend",
        providerAccountId: "resend",
        recipientEmail: "operations@shipswift.example",
        templateName: "public_inquiry_operations",
        requestId: `req-del-${suffix}`,
      })
      deliveredInquiryId = deliveredCreated.inquiry.id
      deliveredOutboxId = deliveredCreated.inquiry.outboxEventId

      await commRepo.markInquiryDeliveryResult({
        inquiryId: deliveredInquiryId,
        deliveryInternalMessageId: deliveredInternalId,
        inquiryStatus: "dispatched",
        deliveryStatus: "accepted",
        externalMessageId: deliveredMsgId,
      })

      await emailWebhookRoute(
        new Request("http://localhost:3000/api/v1/webhooks/email", {
          method: "POST",
          headers: { "Content-Type": "application/json", "svix-id": deliveredEventId },
          body: JSON.stringify({ type: "email.delivered", data: { email_id: deliveredMsgId } }),
        }),
      )
      await emailWebhookRoute(
        new Request("http://localhost:3000/api/v1/webhooks/email", {
          method: "POST",
          headers: { "Content-Type": "application/json", "svix-id": delayedSentEventId },
          body: JSON.stringify({ type: "email.sent", data: { email_id: deliveredMsgId } }),
        }),
      )

      const finalDelivered = await prisma.emailDelivery.findUniqueOrThrow({
        where: { internalMessageId: deliveredInternalId },
      })
      expect(finalDelivered.status).toBe("delivered")

      // 3. Concurrent overlap: worker pauses mid-transaction while bounce webhook arrives for the same externalMessageId
      const overlapMsgId = `re-overlap-${suffix}`
      const overlapInternalId = `inq-overlap-${suffix}`
      const overlapBounceEventId = `svix-overlap-bounce-${suffix}`
      const overlapCreated = await commRepo.createPublicInquiryWithOutbox({
        name: "Overlap Bounce",
        email: `overlap-${suffix}@northstar.example`,
        companyName: "Overlap Corp",
        topic: "Road freight",
        frequency: null,
        message: "Testing concurrent worker commit and bounce webhook overlap.",
        deliveryInternalMessageId: overlapInternalId,
        provider: "resend",
        providerAccountId: "resend",
        recipientEmail: "operations@shipswift.example",
        templateName: "public_inquiry_operations",
        requestId: `req-overlap-${suffix}`,
      })

      const pool = getPgPool()!
      const blockerClient = await pool.connect()
      try {
        await blockerClient.query("BEGIN")
        await blockerClient.query(
          `SELECT id FROM email_deliveries WHERE internal_message_id = $1 FOR UPDATE`,
          [overlapInternalId],
        )

        const workerPromise = commRepo.markInquiryDeliveryResult({
          inquiryId: overlapCreated.inquiry.id,
          deliveryInternalMessageId: overlapInternalId,
          inquiryStatus: "dispatched",
          deliveryStatus: "accepted",
          externalMessageId: overlapMsgId,
        })

        // Allow workerPromise to acquire advisory lock and block on the row lock
        await new Promise((resolve) => setTimeout(resolve, 60))

        const webhookPromise = emailWebhookRoute(
          new Request("http://localhost:3000/api/v1/webhooks/email", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "svix-id": overlapBounceEventId,
            },
            body: JSON.stringify({
              type: "email.bounced",
              data: {
                email_id: overlapMsgId,
                bounce: { message: "Overlap bounce" },
              },
            }),
          }),
        )

        await new Promise((resolve) => setTimeout(resolve, 60))
        await blockerClient.query("COMMIT")

        const [, overlapWebhookRes] = await Promise.all([workerPromise, webhookPromise])
        expect(overlapWebhookRes.status).toBe(200)

        const overlapWebhook = await prisma.webhookEvent.findUniqueOrThrow({
          where: {
            provider_providerAccountId_externalEventId: {
              provider: "resend",
              providerAccountId: "default",
              externalEventId: overlapBounceEventId,
            },
          },
        })
        expect(overlapWebhook.status).toBe("processed")

        const overlapDelivery = await prisma.emailDelivery.findUniqueOrThrow({
          where: { internalMessageId: overlapInternalId },
        })
        expect(overlapDelivery.status).toBe("bounced")

        const overlapInquiry = await prisma.publicInquiry.findUniqueOrThrow({
          where: { id: overlapCreated.inquiry.id },
        })
        expect(overlapInquiry.status).toBe("failed")
      } finally {
        await blockerClient.query("ROLLBACK").catch(() => undefined)
        blockerClient.release()
        await prisma.webhookEvent
          .deleteMany({ where: { externalEventId: overlapBounceEventId } })
          .catch(() => undefined)
        await prisma.emailDelivery
          .deleteMany({ where: { internalMessageId: overlapInternalId } })
          .catch(() => undefined)
        if (overlapCreated.inquiry.outboxEventId) {
          await prisma.outboxEvent
            .deleteMany({ where: { id: overlapCreated.inquiry.outboxEventId } })
            .catch(() => undefined)
        }
        await prisma.publicInquiry
          .deleteMany({ where: { id: overlapCreated.inquiry.id } })
          .catch(() => undefined)
      }

      // 4. Retry recovery: transient provider timeout on attempt 1, success on attempt 2, then email.delivered
      const retryInternalId = `inq-retry-${suffix}`
      const retryMsgId = `re-retry-${suffix}`
      const retryRecipientEmail = `ops-retry-${suffix}@shipswift.example`
      const retryDeliveredEventId = `svix-retry-delivered-${suffix}`
      const retryCreated = await commRepo.createPublicInquiryWithOutbox({
        name: "Retry Recovery",
        email: `retry-${suffix}@northstar.example`,
        companyName: "Retry Corp",
        topic: "Ocean freight",
        frequency: null,
        message: "Testing transient timeout followed by successful retry and delivery callback.",
        deliveryInternalMessageId: retryInternalId,
        provider: "resend",
        providerAccountId: "resend",
        recipientEmail: retryRecipientEmail,
        templateName: "public_inquiry_operations",
        requestId: `req-retry-${suffix}`,
      })

      try {
        let attempt = 0
        const flakyDeps = {
          repo: commRepo,
          operationsInboxEmail: retryRecipientEmail,
          emailSender: {
            provider: "resend",
            providerAccountId: "resend",
            async send() {
              attempt += 1
              if (attempt !== 2) {
                throw new Error("Simulated provider timeout")
              }
              return {
                provider: "resend",
                providerAccountId: "resend",
                externalMessageId: retryMsgId,
                status: "accepted" as const,
              }
            },
          },
        }

        await expect(
          processInquiryOutboxEmail(flakyDeps, {
            inquiryId: retryCreated.inquiry.id,
            internalMessageId: retryInternalId,
          }),
        ).rejects.toThrow(/timeout/i)

        const failedDelivery = await prisma.emailDelivery.findUniqueOrThrow({
          where: { internalMessageId: retryInternalId },
        })
        expect(failedDelivery.status).toBe("failed")
        const failedInquiry = await prisma.publicInquiry.findUniqueOrThrow({
          where: { id: retryCreated.inquiry.id },
        })
        expect(failedInquiry.status).toBe("failed")

        const job = {
          inquiryId: retryCreated.inquiry.id,
          internalMessageId: retryInternalId,
        }
        // While one retry is waiting on its provider, another retry succeeds.
        await processInquiryOutboxEmail(
          {
            ...flakyDeps,
            emailSender: {
              ...flakyDeps.emailSender,
              async send() {
                await processInquiryOutboxEmail(flakyDeps, job)
                throw new Error("Timed out after another worker completed the send")
              },
            },
          },
          job,
        )

        const retriedDelivery = await prisma.emailDelivery.findUniqueOrThrow({
          where: { internalMessageId: retryInternalId },
        })
        expect(retriedDelivery.status).toBe("accepted")
        expect(retriedDelivery.lastError).toBeNull()
        const dispatchedInquiry = await prisma.publicInquiry.findUniqueOrThrow({
          where: { id: retryCreated.inquiry.id },
        })
        expect(dispatchedInquiry.status).toBe("dispatched")

        const deliveredAfterRetryRes = await emailWebhookRoute(
          new Request("http://localhost:3000/api/v1/webhooks/email", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "svix-id": retryDeliveredEventId,
            },
            body: JSON.stringify({
              type: "email.delivered",
              data: { email_id: retryMsgId },
            }),
          }),
        )
        expect(deliveredAfterRetryRes.status).toBe(200)

        const finalRetryDelivery = await prisma.emailDelivery.findUniqueOrThrow({
          where: { internalMessageId: retryInternalId },
        })
        expect(finalRetryDelivery.status).toBe("delivered")
        const finalRetryInquiry = await prisma.publicInquiry.findUniqueOrThrow({
          where: { id: retryCreated.inquiry.id },
        })
        expect(finalRetryInquiry.status).toBe("dispatched")

        // A worker that claimed this job before confirmation can report a late timeout.
        await commRepo.markInquiryDeliveryResult({
          inquiryId: retryCreated.inquiry.id,
          deliveryInternalMessageId: retryInternalId,
          inquiryStatus: "failed",
          deliveryStatus: "failed",
          errorMessage: "Replay timed out",
        })
        expect(
          await prisma.emailDelivery.findUniqueOrThrow({
            where: { internalMessageId: retryInternalId },
          }),
        ).toMatchObject({ status: "delivered", externalMessageId: retryMsgId, lastError: null })
        expect(
          await prisma.publicInquiry.findUniqueOrThrow({ where: { id: retryCreated.inquiry.id } }),
        ).toMatchObject({ status: "dispatched" })

        // Replaying after confirmation completes without sending the email again.
        await processInquiryOutboxEmail(flakyDeps, job)
        expect(attempt).toBe(2)
      } finally {
        await prisma.webhookEvent
          .deleteMany({ where: { externalEventId: retryDeliveredEventId } })
          .catch(() => undefined)
        await prisma.emailDelivery
          .deleteMany({ where: { internalMessageId: retryInternalId } })
          .catch(() => undefined)
        if (retryCreated.inquiry.outboxEventId) {
          await prisma.outboxEvent
            .deleteMany({ where: { id: retryCreated.inquiry.outboxEventId } })
            .catch(() => undefined)
        }
        await prisma.publicInquiry
          .deleteMany({ where: { id: retryCreated.inquiry.id } })
          .catch(() => undefined)
      }
    } finally {
      await prisma.webhookEvent
        .deleteMany({
          where: {
            externalEventId: {
              in: [
                earlyBounceEventId,
                lateDeliveredEventId,
                lateSentEventId,
                deliveredEventId,
                delayedSentEventId,
              ],
            },
          },
        })
        .catch(() => undefined)
      await prisma.emailDelivery
        .deleteMany({
          where: {
            internalMessageId: { in: [earlyDeliveryInternalId, deliveredInternalId] },
          },
        })
        .catch(() => undefined)
      const outboxIds = [earlyOutboxId, deliveredOutboxId].filter((id): id is string => Boolean(id))
      if (outboxIds.length > 0) {
        await prisma.outboxEvent
          .deleteMany({ where: { id: { in: outboxIds } } })
          .catch(() => undefined)
      }
      const inquiryIds = [earlyInquiryId, deliveredInquiryId].filter((id): id is string =>
        Boolean(id),
      )
      if (inquiryIds.length > 0) {
        await prisma.publicInquiry
          .deleteMany({ where: { id: { in: inquiryIds } } })
          .catch(() => undefined)
      }
      await prisma.emailSuppression
        .deleteMany({ where: { email: "operations@shipswift.example" } })
        .catch(() => undefined)
    }
  })
})
