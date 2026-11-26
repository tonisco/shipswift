import { AuthorizationError, ConflictError, UnauthenticatedError } from "./errors"

export type StaffRole = "none" | "operations" | "finance" | "config_admin"
export type CompanyMemberRole = "customer_admin" | "customer_member"
export type MembershipStatus = "active" | "removed" | "left"
export type CompanyStatus = "active" | "closed"
export type InvitationStatus = "pending" | "accepted" | "declined" | "revoked" | "expired"

export interface ActorCompanyMembership {
  readonly membershipId: string
  readonly companyId: string
  readonly companyName: string
  readonly role: CompanyMemberRole
  readonly status: MembershipStatus
}

export interface ActorSessionContext {
  readonly userId: string
  readonly email: string
  readonly name: string
  readonly emailVerified: boolean
  readonly twoFactorEnabled: boolean
  readonly staffRole: StaffRole
  readonly sessionId: string
  readonly sessionTwoFactorVerifiedAt: Date | null
  readonly deletedAt: Date | null
  readonly memberships: readonly ActorCompanyMembership[]
  readonly staffAssignedCompanyIds: readonly string[]
  readonly activeCompanyId: string | null
}

export interface TwoFactorGateState {
  readonly requiredByPolicy: boolean
  readonly enrolled: boolean
  readonly verifiedForCurrentSession: boolean
  readonly requiresEnrollment: boolean
  readonly requiresChallenge: boolean
}

export function isStaffRole(role: StaffRole): boolean {
  return role !== "none"
}

export function getTwoFactorGateState(actor: ActorSessionContext): TwoFactorGateState {
  const enrolled = actor.twoFactorEnabled
  const requiredByPolicy = enrolled || isStaffRole(actor.staffRole)
  const verifiedForCurrentSession = !requiredByPolicy || actor.sessionTwoFactorVerifiedAt !== null
  const requiresEnrollment = isStaffRole(actor.staffRole) && !enrolled
  const requiresChallenge = enrolled && actor.sessionTwoFactorVerifiedAt === null

  return {
    requiredByPolicy,
    enrolled,
    verifiedForCurrentSession,
    requiresEnrollment,
    requiresChallenge,
  }
}

export function assertAuthenticated(actor: ActorSessionContext | null): ActorSessionContext {
  if (!actor || actor.deletedAt !== null) {
    throw new UnauthenticatedError()
  }
  return actor
}

export function assertEmailVerified(actor: ActorSessionContext): ActorSessionContext {
  if (!actor.emailVerified) {
    throw new AuthorizationError(
      "Verify your email address before performing this operation.",
      "email_verification_required",
    )
  }
  return actor
}

export function assertSessionAssured(actor: ActorSessionContext | null): ActorSessionContext {
  const authenticated = assertAuthenticated(actor)
  const gate = getTwoFactorGateState(authenticated)

  if (gate.requiresEnrollment) {
    throw new AuthorizationError(
      "Staff accounts must enroll authenticator two-factor verification before accessing workspace resources.",
      "mfa_enrollment_required",
    )
  }

  if (gate.requiresChallenge) {
    throw new AuthorizationError(
      "Two-factor verification is required for the current session.",
      "mfa_required",
    )
  }

  return authenticated
}

export function findActiveMembership(
  actor: ActorSessionContext,
  companyId: string,
): ActorCompanyMembership | null {
  return (
    actor.memberships.find(
      (membership) => membership.companyId === companyId && membership.status === "active",
    ) ?? null
  )
}

export function isStaffAssignedToCompany(actor: ActorSessionContext, companyId: string): boolean {
  return (
    (actor.staffRole === "operations" || actor.staffRole === "finance") &&
    actor.staffAssignedCompanyIds.includes(companyId)
  )
}

export function assertCompanyRead(actor: ActorSessionContext, companyId: string): void {
  assertSessionAssured(actor)
  const membership = findActiveMembership(actor, companyId)
  if (membership) {
    return
  }

  if (isStaffAssignedToCompany(actor, companyId)) {
    return
  }

  throw new AuthorizationError("You do not have access to this company.")
}

export function assertCompanyWrite(actor: ActorSessionContext, companyId: string): void {
  assertSessionAssured(actor)
  const membership = findActiveMembership(actor, companyId)
  if (membership?.role === "customer_admin") {
    return
  }

  throw new AuthorizationError(
    "Company administrator access is required to update company settings.",
  )
}

export function assertTeamRead(actor: ActorSessionContext, companyId: string): void {
  assertSessionAssured(actor)
  const membership = findActiveMembership(actor, companyId)
  if (membership) {
    return
  }

  if (actor.staffRole === "operations" && actor.staffAssignedCompanyIds.includes(companyId)) {
    return
  }

  throw new AuthorizationError("You do not have permission to view this company's team.")
}

export function assertTeamManage(actor: ActorSessionContext, companyId: string): void {
  assertSessionAssured(actor)
  const membership = findActiveMembership(actor, companyId)
  if (membership?.role === "customer_admin") {
    return
  }

  throw new AuthorizationError("Company administrator permission is required to manage members.")
}

export function assertActiveAdminRemains(activeAdminCount: number, isTargetAdmin: boolean): void {
  if (isTargetAdmin && activeAdminCount <= 1) {
    throw new ConflictError(
      "Transfer the company administrator role to another active member before removing or demoting the final administrator.",
      "last_admin_required",
    )
  }
}

export function assertStaffDirectoryRead(actor: ActorSessionContext): void {
  assertSessionAssured(actor)
  if (actor.staffRole === "operations" || actor.staffRole === "finance") {
    return
  }

  throw new AuthorizationError("Assigned operations or finance staff permission is required.")
}

export function assertStaffCustomerWrite(actor: ActorSessionContext, companyId: string): void {
  assertSessionAssured(actor)
  if (actor.staffRole !== "operations" || !actor.staffAssignedCompanyIds.includes(companyId)) {
    throw new AuthorizationError(
      "Assigned operations permission is required to update customer records.",
    )
  }
}

export function assertStaffOperationsQueue(actor: ActorSessionContext | null): ActorSessionContext {
  const verified = assertSessionAssured(actor)
  if (verified.staffRole !== "operations") {
    throw new AuthorizationError("Operations permission is required to manage inquiry queues.")
  }
  return verified
}

export function assertActivityLogAccess(actor: ActorSessionContext): void {
  assertSessionAssured(actor)
  if (!isStaffRole(actor.staffRole)) {
    throw new AuthorizationError("Staff permission is required to view activity logs.")
  }
}

export function assertInvitationAcceptable(input: {
  readonly actorEmail: string
  readonly invitationEmail: string
  readonly status: InvitationStatus
  readonly expiresAt: Date
  readonly now: Date
}): void {
  if (input.status !== "pending") {
    throw new ConflictError("This invitation is no longer available.", "invitation_unavailable")
  }

  if (input.expiresAt.getTime() <= input.now.getTime()) {
    throw new ConflictError("This invitation has expired.", "invitation_expired")
  }

  if (input.actorEmail.trim().toLowerCase() !== input.invitationEmail.trim().toLowerCase()) {
    throw new AuthorizationError(
      "Sign in with the invited email address to accept this invitation.",
      "invitation_email_mismatch",
    )
  }
}
