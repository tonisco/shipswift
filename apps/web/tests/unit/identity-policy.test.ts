import { createHmac } from "node:crypto"

import { describe, expect, it } from "vitest"

import {
  mapProviderEventToDeliveryStatus,
  redactSensitiveText,
  shouldAdvanceEmailDeliveryStatus,
} from "@/server/modules/communications/domain/email"
import { verifyResendWebhookSignature } from "@/server/modules/communications/infrastructure/resend-webhook-verifier"
import {
  type ActorSessionContext,
  assertActiveAdminRemains,
  assertCompanyRead,
  assertCompanyWrite,
  assertInvitationAcceptable,
  assertSessionAssured,
  assertStaffCustomerWrite,
  getTwoFactorGateState,
} from "@/server/modules/identity/domain/access"

function buildActor(overrides: Partial<ActorSessionContext> = {}): ActorSessionContext {
  return {
    userId: "user-1",
    email: "user@northstar.example",
    name: "Test User",
    emailVerified: true,
    twoFactorEnabled: false,
    staffRole: "none",
    sessionId: "session-1",
    sessionTwoFactorVerifiedAt: null,
    deletedAt: null,
    memberships: [
      {
        membershipId: "m-1",
        companyId: "company-a",
        companyName: "Northstar Home",
        role: "customer_admin",
        status: "active",
      },
    ],
    staffAssignedCompanyIds: [],
    activeCompanyId: "company-a",
    ...overrides,
  }
}

describe("identity authorization and assurance policies", () => {
  it("requires staff enrollment and current-session 2FA assurance even across OAuth logins", () => {
    const unenrolledStaff = buildActor({
      staffRole: "operations",
      twoFactorEnabled: false,
      sessionTwoFactorVerifiedAt: null,
    })
    expect(() => assertSessionAssured(unenrolledStaff)).toThrow(/enroll authenticator/i)

    const unchallengedStaff = buildActor({
      staffRole: "finance",
      twoFactorEnabled: true,
      sessionTwoFactorVerifiedAt: null,
    })
    expect(() => assertSessionAssured(unchallengedStaff)).toThrow(
      /Two-factor verification is required/i,
    )
    expect(getTwoFactorGateState(unchallengedStaff).verifiedForCurrentSession).toBe(false)

    const verifiedStaff = buildActor({
      staffRole: "operations",
      twoFactorEnabled: true,
      sessionTwoFactorVerifiedAt: new Date(),
    })
    expect(() => assertSessionAssured(verifiedStaff)).not.toThrow()
  })

  it("enforces strict cross-company tenant boundaries and assigned staff scope", () => {
    const companyAAdmin = buildActor()
    expect(() => assertCompanyRead(companyAAdmin, "company-a")).not.toThrow()
    expect(() => assertCompanyRead(companyAAdmin, "company-b")).toThrow(/do not have access/i)
    expect(() => assertCompanyWrite(companyAAdmin, "company-b")).toThrow(/administrator access/i)

    const companyAMember = buildActor({
      memberships: [
        {
          membershipId: "m-2",
          companyId: "company-a",
          companyName: "Northstar Home",
          role: "customer_member",
          status: "active",
        },
      ],
    })
    expect(() => assertCompanyWrite(companyAMember, "company-a")).toThrow(/administrator/i)

    const financeStaff = buildActor({
      staffRole: "finance",
      twoFactorEnabled: true,
      sessionTwoFactorVerifiedAt: new Date(),
      memberships: [],
      staffAssignedCompanyIds: ["company-a"],
    })
    expect(() => assertCompanyRead(financeStaff, "company-a")).not.toThrow()
    expect(() => assertCompanyRead(financeStaff, "company-b")).toThrow(/do not have access/i)
    expect(() => assertStaffCustomerWrite(financeStaff, "company-a")).toThrow(
      /operations permission/i,
    )
  })

  it("blocks removing the final company administrator and rejects expired or mismatched invites", () => {
    expect(() => assertActiveAdminRemains(1, true)).toThrow(/Transfer the company administrator/i)
    expect(() => assertActiveAdminRemains(2, true)).not.toThrow()

    expect(() =>
      assertInvitationAcceptable({
        actorEmail: "wrong@example.com",
        invitationEmail: "invited@example.com",
        status: "pending",
        expiresAt: new Date(Date.now() + 60_000),
        now: new Date(),
      }),
    ).toThrow(/invited email/i)

    expect(() =>
      assertInvitationAcceptable({
        actorEmail: "invited@example.com",
        invitationEmail: "invited@example.com",
        status: "pending",
        expiresAt: new Date(Date.now() - 1_000),
        now: new Date(),
      }),
    ).toThrow(/expired/i)
  })

  it("redacts authentication link tokens and secrets from error text", () => {
    const sanitized = redactSensitiveText(
      "Failed sending https://app.shipswift.example/verify-email?token=super-secret-123&foo=bar Authorization: Bearer abc.def",
    )
    expect(sanitized).not.toContain("super-secret-123")
    expect(sanitized).not.toContain("abc.def")
    expect(sanitized).toContain("[REDACTED]")
  })

  it("maps provider email webhook events and verifies Svix/Resend HMAC signatures", () => {
    expect(mapProviderEventToDeliveryStatus("email.delivered")).toBe("delivered")
    expect(mapProviderEventToDeliveryStatus("email.bounced")).toBe("bounced")
    expect(mapProviderEventToDeliveryStatus("email.complained")).toBe("complained")
    expect(mapProviderEventToDeliveryStatus("email.unknown")).toBeNull()

    const rawSecret = Buffer.from("shipswift-webhook-secret", "utf8").toString("base64")
    const whsec = `whsec_${rawSecret}`
    const svixId = "msg_12345"
    const nowSec = Math.floor(Date.now() / 1000)
    const rawBody = JSON.stringify({ type: "email.delivered", data: { email_id: "em_1" } })
    const sig = createHmac("sha256", Buffer.from(rawSecret, "base64"))
      .update(`${svixId}.${nowSec}.${rawBody}`, "utf8")
      .digest("base64")

    expect(() =>
      verifyResendWebhookSignature({
        rawBody,
        headers: new Headers({
          "svix-id": svixId,
          "svix-timestamp": String(nowSec),
          "svix-signature": `v1,${sig}`,
        }),
        secret: whsec,
      }),
    ).not.toThrow()

    expect(() =>
      verifyResendWebhookSignature({
        rawBody,
        headers: new Headers({
          "svix-id": svixId,
          "svix-timestamp": String(nowSec),
          "svix-signature": "v1,invalidsignature==",
        }),
        secret: whsec,
      }),
    ).toThrow(/signature verification failed/i)
  })

  it("enforces monotonic email delivery status progression against delayed callbacks", () => {
    expect(shouldAdvanceEmailDeliveryStatus("queued", "accepted")).toBe(true)
    expect(shouldAdvanceEmailDeliveryStatus("accepted", "delivered")).toBe(true)
    expect(shouldAdvanceEmailDeliveryStatus("accepted", "bounced")).toBe(true)
    expect(shouldAdvanceEmailDeliveryStatus("delivered", "bounced")).toBe(true)

    expect(shouldAdvanceEmailDeliveryStatus("delivered", "accepted")).toBe(false)
    expect(shouldAdvanceEmailDeliveryStatus("bounced", "delivered")).toBe(false)
    expect(shouldAdvanceEmailDeliveryStatus("bounced", "accepted")).toBe(false)
    expect(shouldAdvanceEmailDeliveryStatus("failed", "accepted")).toBe(false)
  })

  it("enforces matching email, non-expiry, and verified session on invitation actions", () => {
    const future = new Date("2026-12-20T00:00:00Z")
    const past = new Date("2026-12-01T00:00:00Z")
    const now = new Date("2026-12-10T00:00:00Z")

    expect(() =>
      assertInvitationAcceptable({
        actorEmail: "user@northstar.example",
        invitationEmail: "user@northstar.example",
        status: "declined",
        expiresAt: future,
        now,
      }),
    ).toThrow(/no longer available/i)

    expect(() =>
      assertInvitationAcceptable({
        actorEmail: "other@northstar.example",
        invitationEmail: "user@northstar.example",
        status: "pending",
        expiresAt: future,
        now,
      }),
    ).toThrow(/invited email address/i)

    expect(() =>
      assertInvitationAcceptable({
        actorEmail: "user@northstar.example",
        invitationEmail: "user@northstar.example",
        status: "pending",
        expiresAt: past,
        now,
      }),
    ).toThrow(/expired/i)

    expect(() =>
      assertInvitationAcceptable({
        actorEmail: "USER@northstar.example",
        invitationEmail: "user@northstar.example",
        status: "pending",
        expiresAt: future,
        now,
      }),
    ).not.toThrow()
  })
})
