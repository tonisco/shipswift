import { createHash, randomBytes } from "node:crypto"

import {
  type ActorSessionContext,
  assertActivityLogAccess,
  assertAuthenticated,
  assertCompanyRead,
  assertCompanyWrite,
  assertEmailVerified,
  assertSessionAssured,
  assertStaffCustomerWrite,
  assertStaffDirectoryRead,
  assertTeamManage,
  assertTeamRead,
  type CompanyMemberRole,
  findActiveMembership,
  getTwoFactorGateState,
  isStaffAssignedToCompany,
} from "../domain/access"
import { AuthorizationError, ConflictError, NotFoundError } from "../domain/errors"
import type {
  AuditEntryDetail,
  BillingProfileDetail,
  CompanyDetail,
  CompanyMemberDetail,
  DeletionRequestDetail,
  FreshIdentityProof,
  IdentityReauthenticator,
  IdentityRepository,
  InvitationDetail,
  InvitationNotifier,
  UserPreferencesDetail,
} from "./ports"

export function hashInvitationToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex")
}

export function generateInvitationToken(): {
  readonly rawToken: string
  readonly tokenHash: string
} {
  const rawToken = randomBytes(24).toString("base64url")
  return { rawToken, tokenHash: hashInvitationToken(rawToken) }
}

const DEFAULT_RETAINED_SUMMARY =
  "Operational records owned by active companies and immutable security/billing audit logs remain retained under company ownership; personal user identifiers and active sessions are removed upon completion."

export async function getMeContext(repo: IdentityRepository, actor: ActorSessionContext | null) {
  const user = assertAuthenticated(actor)
  const gate = getTwoFactorGateState(user)
  const preferences = await repo.getUserPreferences(user.userId)
  const activeMembership =
    user.memberships.find(
      (m) =>
        m.companyId === (preferences.activeCompanyId ?? user.activeCompanyId) &&
        m.status === "active",
    ) ??
    user.memberships.find((m) => m.status === "active") ??
    null

  return {
    user: {
      id: user.userId,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      twoFactorEnabled: user.twoFactorEnabled,
      staffRole: user.staffRole,
    },
    assurance: {
      requiredByPolicy: gate.requiredByPolicy,
      twoFactorVerifiedForSession: gate.verifiedForCurrentSession,
      requiresTwoFactorEnrollment: gate.requiresEnrollment,
      requiresTwoFactorChallenge: gate.requiresChallenge,
    },
    activeCompanyId: activeMembership?.companyId ?? null,
    activeRole: activeMembership?.role ?? null,
    memberships: user.memberships.filter((m) => m.status === "active"),
    preferences,
  }
}

export async function updateMePreferences(
  repo: IdentityRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly shipmentUpdatesEmail?: boolean
    readonly billingUpdatesEmail?: boolean
    readonly marketingOptIn?: boolean
    readonly timezone?: string
  },
): Promise<UserPreferencesDetail> {
  const user = assertSessionAssured(actor)
  return repo.updateUserPreferences(user.userId, input)
}

export async function switchActiveCompany(
  repo: IdentityRepository,
  actor: ActorSessionContext | null,
  companyId: string,
  requestId: string,
): Promise<{ readonly activeCompanyId: string }> {
  const user = assertSessionAssured(actor)
  const membership = findActiveMembership(user, companyId)
  if (!membership) {
    await repo.recordAuditEvent({
      companyId,
      actorId: user.userId,
      action: "identity.active_company_denied",
      resourceType: "company",
      resourceId: companyId,
      requestId,
    })
    throw new AuthorizationError("You are not an active member of the requested company.")
  }

  await repo.setActiveCompany(user.userId, companyId, requestId)
  return { activeCompanyId: companyId }
}

export async function createCompanyOnboarding(
  repo: IdentityRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly name: string
    readonly legalName?: string | null
    readonly country: string
    readonly addressLine1?: string | null
    readonly city?: string | null
    readonly postalCode?: string | null
    readonly primaryEmail?: string | null
    readonly phone?: string | null
    readonly defaultService?: string
    readonly defaultVolume?: string | null
    readonly defaultLane?: string | null
    readonly requestId: string
  },
): Promise<CompanyDetail> {
  const user = assertSessionAssured(actor)
  return repo.createCompanyWithAdmin({
    userId: user.userId,
    name: input.name.trim(),
    legalName: input.legalName?.trim() || null,
    country: input.country.trim(),
    addressLine1: input.addressLine1?.trim() || null,
    city: input.city?.trim() || null,
    postalCode: input.postalCode?.trim() || null,
    primaryEmail: input.primaryEmail?.trim() || user.email,
    phone: input.phone?.trim() || null,
    defaultService: input.defaultService?.trim() || "Ocean freight",
    defaultVolume: input.defaultVolume?.trim() || null,
    defaultLane: input.defaultLane?.trim() || null,
    requestId: input.requestId,
  })
}

export async function getCompanyDetails(
  repo: IdentityRepository,
  actor: ActorSessionContext | null,
  companyId: string,
): Promise<CompanyDetail> {
  const user = assertAuthenticated(actor)
  assertCompanyRead(user, companyId)
  const company = await repo.getCompanyById(companyId)
  if (!company) {
    throw new NotFoundError("Company not found.")
  }
  return company
}

export async function updateCompanyDetails(
  repo: IdentityRepository,
  actor: ActorSessionContext | null,
  companyId: string,
  input: {
    readonly name?: string
    readonly legalName?: string | null
    readonly country?: string
    readonly addressLine1?: string | null
    readonly city?: string | null
    readonly postalCode?: string | null
    readonly primaryEmail?: string | null
    readonly phone?: string | null
    readonly defaultService?: string
    readonly defaultVolume?: string | null
    readonly defaultLane?: string | null
    readonly requestId: string
  },
): Promise<CompanyDetail> {
  const user = assertAuthenticated(actor)
  assertCompanyWrite(user, companyId)
  const updated = await repo.updateCompany(companyId, {
    ...input,
    actorId: user.userId,
  })
  if (!updated) {
    throw new NotFoundError("Company not found.")
  }
  return updated
}

export async function getCompanyBillingSettings(
  repo: IdentityRepository,
  actor: ActorSessionContext | null,
  companyId: string,
): Promise<BillingProfileDetail> {
  const user = assertAuthenticated(actor)
  assertCompanyRead(user, companyId)
  const profile = await repo.getBillingProfile(companyId)
  if (!profile) {
    throw new NotFoundError("Billing settings not found.")
  }
  return profile
}

export async function updateCompanyBillingSettings(
  repo: IdentityRepository,
  actor: ActorSessionContext | null,
  companyId: string,
  input: {
    readonly billingName?: string
    readonly billingEmail?: string
    readonly taxId?: string | null
    readonly addressLine1?: string | null
    readonly city?: string | null
    readonly country?: string
    readonly currency?: string
    readonly paymentTermsDays?: number
    readonly requestId: string
  },
): Promise<BillingProfileDetail> {
  const user = assertAuthenticated(actor)
  assertCompanyWrite(user, companyId)
  const updated = await repo.updateBillingProfile(companyId, {
    ...input,
    actorId: user.userId,
  })
  if (!updated) {
    throw new NotFoundError("Billing settings not found.")
  }
  return updated
}

export async function listCompanyMembers(
  repo: IdentityRepository,
  actor: ActorSessionContext | null,
  companyId: string,
): Promise<readonly CompanyMemberDetail[]> {
  const user = assertAuthenticated(actor)
  assertTeamRead(user, companyId)
  return repo.listCompanyMembers(companyId)
}

export async function updateCompanyMemberRole(
  repo: IdentityRepository,
  actor: ActorSessionContext | null,
  companyId: string,
  memberId: string,
  role: CompanyMemberRole,
  requestId: string,
): Promise<CompanyMemberDetail> {
  const user = assertAuthenticated(actor)
  assertTeamManage(user, companyId)
  return repo.updateCompanyMemberRoleAtomic({
    companyId,
    memberId,
    role,
    actorId: user.userId,
    requestId,
  })
}

export async function removeCompanyMember(
  repo: IdentityRepository,
  actor: ActorSessionContext | null,
  companyId: string,
  memberId: string,
  requestId: string,
): Promise<void> {
  const user = assertAuthenticated(actor)
  assertTeamManage(user, companyId)
  await repo.removeCompanyMemberAtomic({
    companyId,
    memberId,
    actorId: user.userId,
    requestId,
  })
}

export async function leaveCompany(
  repo: IdentityRepository,
  actor: ActorSessionContext | null,
  companyId: string,
  requestId: string,
): Promise<void> {
  const user = assertSessionAssured(actor)
  const membership = findActiveMembership(user, companyId)
  if (!membership) {
    throw new AuthorizationError("You are not an active member of this company.")
  }
  await repo.leaveCompanyAtomic({
    companyId,
    userId: user.userId,
    requestId,
  })
}

export async function transferCompanyAdmin(
  repo: IdentityRepository,
  reauthenticator: IdentityReauthenticator,
  actor: ActorSessionContext | null,
  companyId: string,
  input: {
    readonly toMemberId: string
    readonly proof: FreshIdentityProof
    readonly requestHeaders?: Headers
    readonly requestId: string
  },
): Promise<readonly CompanyMemberDetail[]> {
  const user = assertSessionAssured(actor)
  assertTeamManage(user, companyId)
  await reauthenticator.assertFreshIdentity({
    actor: user,
    proof: input.proof,
    requestHeaders: input.requestHeaders,
  })
  return repo.transferCompanyAdminAtomic({
    companyId,
    fromUserId: user.userId,
    toMemberId: input.toMemberId,
    requestId: input.requestId,
  })
}

export async function listCompanyInvitations(
  repo: IdentityRepository,
  actor: ActorSessionContext | null,
  companyId: string,
): Promise<readonly InvitationDetail[]> {
  const user = assertAuthenticated(actor)
  assertTeamRead(user, companyId)
  return repo.listCompanyInvitations(companyId)
}

export async function createCompanyInvitation(
  repo: IdentityRepository,
  notifier: InvitationNotifier,
  actor: ActorSessionContext | null,
  companyId: string,
  input: {
    readonly email: string
    readonly name?: string | null
    readonly role: CompanyMemberRole
    readonly requestId: string
  },
): Promise<{ readonly invitation: InvitationDetail; readonly rawToken: string }> {
  const user = assertAuthenticated(actor)
  assertTeamManage(user, companyId)

  const { rawToken, tokenHash } = generateInvitationToken()
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)

  const invitation = await repo.createCompanyInvitation({
    companyId,
    email: input.email.trim().toLowerCase(),
    name: input.name?.trim() || null,
    role: input.role,
    tokenHash,
    invitedById: user.userId,
    expiresAt,
    requestId: input.requestId,
  })

  await notifier.sendInvitationEmail({
    recipientEmail: invitation.email,
    recipientName: invitation.name,
    companyName: invitation.companyName,
    role: invitation.role,
    rawToken,
    expiresAt,
  })

  return { invitation, rawToken }
}

export async function revokeCompanyInvitation(
  repo: IdentityRepository,
  actor: ActorSessionContext | null,
  companyId: string,
  invitationId: string,
  requestId: string,
): Promise<void> {
  const user = assertAuthenticated(actor)
  assertTeamManage(user, companyId)
  await repo.revokeCompanyInvitation({
    companyId,
    invitationId,
    actorId: user.userId,
    requestId,
  })
}

export async function previewInvitation(
  repo: IdentityRepository,
  rawToken: string,
): Promise<{
  readonly id: string
  readonly companyName: string
  readonly email: string
  readonly role: CompanyMemberRole
  readonly status: string
  readonly expiresAt: Date
}> {
  const invitation = await repo.findInvitationByTokenHash(hashInvitationToken(rawToken))
  if (!invitation) {
    throw new NotFoundError("Invitation was not found.", "invitation_unavailable")
  }

  const effectiveStatus =
    invitation.status === "pending" && invitation.expiresAt.getTime() <= Date.now()
      ? "expired"
      : invitation.status

  return {
    id: invitation.id,
    companyName: invitation.companyName,
    email: invitation.email,
    role: invitation.role,
    status: effectiveStatus,
    expiresAt: invitation.expiresAt,
  }
}

export async function acceptCompanyInvitation(
  repo: IdentityRepository,
  actor: ActorSessionContext | null,
  rawToken: string,
  requestId: string,
): Promise<InvitationDetail> {
  const user = assertSessionAssured(actor)
  assertEmailVerified(user)
  return repo.acceptInvitationAtomic({
    tokenHash: hashInvitationToken(rawToken),
    userId: user.userId,
    actorEmail: user.email,
    requestId,
  })
}

export async function declineCompanyInvitation(
  repo: IdentityRepository,
  actor: ActorSessionContext | null,
  rawToken: string,
  requestId: string,
): Promise<InvitationDetail> {
  if (actor && actor.deletedAt === null) {
    assertSessionAssured(actor)
  }
  return repo.declineInvitationAtomic({
    tokenHash: hashInvitationToken(rawToken),
    userId: actor?.userId ?? null,
    actorEmail: actor?.email ?? null,
    requestId,
  })
}

export async function listCustomersForStaff(
  repo: IdentityRepository,
  actor: ActorSessionContext | null,
): Promise<readonly CompanyDetail[]> {
  const user = assertAuthenticated(actor)
  assertStaffDirectoryRead(user)
  return repo.listCustomersByAssignedIds(user.staffAssignedCompanyIds)
}

export async function getCustomerDetailForStaff(
  repo: IdentityRepository,
  actor: ActorSessionContext | null,
  companyId: string,
): Promise<{
  readonly company: CompanyDetail
  readonly billingProfile: BillingProfileDetail | null
  readonly members: readonly CompanyMemberDetail[]
}> {
  const user = assertAuthenticated(actor)
  assertStaffDirectoryRead(user)
  if (!isStaffAssignedToCompany(user, companyId)) {
    throw new AuthorizationError("Company is outside your assigned staff scope.")
  }

  const company = await repo.getCompanyById(companyId)
  if (!company) {
    throw new NotFoundError("Customer company not found.")
  }

  const [billingProfile, members] = await Promise.all([
    repo.getBillingProfile(companyId),
    user.staffRole === "operations"
      ? repo.listCompanyMembers(companyId)
      : Promise.resolve([] as readonly CompanyMemberDetail[]),
  ])

  return { company, billingProfile, members }
}

export async function updateCustomerForStaff(
  repo: IdentityRepository,
  actor: ActorSessionContext | null,
  companyId: string,
  input: {
    readonly defaultService?: string
    readonly defaultLane?: string | null
    readonly primaryEmail?: string | null
    readonly phone?: string | null
    readonly requestId: string
  },
): Promise<CompanyDetail> {
  const user = assertAuthenticated(actor)
  assertStaffCustomerWrite(user, companyId)
  const updated = await repo.updateCompany(companyId, {
    ...input,
    actorId: user.userId,
  })
  if (!updated) {
    throw new NotFoundError("Customer company not found.")
  }
  return updated
}

export async function listActivityForStaff(
  repo: IdentityRepository,
  actor: ActorSessionContext | null,
  input: { readonly companyId?: string; readonly limit?: number },
): Promise<readonly AuditEntryDetail[]> {
  const user = assertAuthenticated(actor)
  assertActivityLogAccess(user)
  if (
    input.companyId &&
    user.staffRole !== "config_admin" &&
    !user.staffAssignedCompanyIds.includes(input.companyId)
  ) {
    throw new AuthorizationError("Requested company audit trail is outside your assigned scope.")
  }

  return repo.listActivityLogs({
    staffRole: user.staffRole,
    assignedCompanyIds: user.staffAssignedCompanyIds,
    companyId: input.companyId,
    limit: Math.min(Math.max(input.limit ?? 50, 1), 100),
  })
}

export async function requestSelfAccountDeletion(
  repo: IdentityRepository,
  notifier: InvitationNotifier,
  reauthenticator: IdentityReauthenticator,
  actor: ActorSessionContext | null,
  input: {
    readonly source: "web_settings" | "mobile_settings"
    readonly confirmEmail: string
    readonly reason?: string | null
    readonly proof: FreshIdentityProof
    readonly requestHeaders?: Headers
    readonly requestId: string
  },
): Promise<DeletionRequestDetail> {
  const user = assertSessionAssured(actor)
  if (input.confirmEmail.trim().toLowerCase() !== user.email.trim().toLowerCase()) {
    throw new AuthorizationError(
      "Entered confirmation email does not match the signed-in account.",
      "reverification_failed",
    )
  }

  await reauthenticator.assertFreshIdentity({
    actor: user,
    proof: input.proof,
    requestHeaders: input.requestHeaders,
  })

  const soleAdminCompanies = await repo.findSoleAdminCompaniesForUser(user.userId)
  if (soleAdminCompanies.length > 0) {
    const names = soleAdminCompanies.map((c) => c.name).join(", ")
    await repo.createDeletionRequestRecord({
      userId: user.userId,
      email: user.email,
      source: input.source,
      status: "blocked_sole_admin",
      reason: input.reason ?? null,
      retainedSummary: `Blocked: transfer or close sole-administrator role for ${names} before deleting your personal account.`,
      requestId: input.requestId,
    })

    throw new ConflictError(
      `Transfer administrator ownership for ${names} before deleting your account.`,
      "sole_admin_transfer_required",
    )
  }

  const originalEmail = user.email
  const completed = await repo.executeSelfAccountDeletionAtomic({
    userId: user.userId,
    source: input.source,
    reason: input.reason ?? null,
    requestId: input.requestId,
  })

  await notifier
    .sendDeletionConfirmationEmail?.({
      recipientEmail: originalEmail,
      source: input.source,
      status: "completed",
      retainedSummary: completed.retainedSummary,
    })
    .catch(() => undefined)

  return completed
}

export async function submitPublicDeletionRequest(
  repo: IdentityRepository,
  notifier: InvitationNotifier,
  input: {
    readonly email: string
    readonly reason?: string | null
    readonly requestId: string
  },
): Promise<DeletionRequestDetail> {
  const email = input.email.trim().toLowerCase()
  const record = await repo.createDeletionRequestRecord({
    userId: null,
    email,
    source: "web_public",
    status: "requested",
    reason: input.reason?.trim() || null,
    retainedSummary: DEFAULT_RETAINED_SUMMARY,
    requestId: input.requestId,
  })

  await notifier
    .sendDeletionConfirmationEmail?.({
      recipientEmail: email,
      source: "web_public",
      status: "requested",
      retainedSummary: DEFAULT_RETAINED_SUMMARY,
    })
    .catch(() => undefined)

  return record
}
