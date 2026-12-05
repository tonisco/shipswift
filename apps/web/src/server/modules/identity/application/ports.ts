import type {
  ActorSessionContext,
  CompanyMemberRole,
  CompanyStatus,
  InvitationStatus,
  MembershipStatus,
  StaffRole,
} from "../domain/access"

export interface CompanyDetail {
  readonly id: string
  readonly name: string
  readonly legalName: string | null
  readonly country: string
  readonly addressLine1: string | null
  readonly city: string | null
  readonly postalCode: string | null
  readonly primaryEmail: string | null
  readonly phone: string | null
  readonly defaultService: string
  readonly defaultVolume: string | null
  readonly defaultLane: string | null
  readonly status: CompanyStatus
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface BillingProfileDetail {
  readonly id: string
  readonly companyId: string
  readonly billingName: string
  readonly billingEmail: string
  readonly taxId: string | null
  readonly addressLine1: string | null
  readonly city: string | null
  readonly country: string
  readonly currency: string
  readonly paymentTermsDays: number
  readonly updatedAt: Date
}

export interface CompanyMemberDetail {
  readonly id: string
  readonly userId: string
  readonly companyId: string
  readonly name: string
  readonly email: string
  readonly role: CompanyMemberRole
  readonly status: MembershipStatus
  readonly twoFactorEnabled: boolean
  readonly createdAt: Date
}

export interface InvitationDetail {
  readonly id: string
  readonly companyId: string
  readonly companyName: string
  readonly email: string
  readonly name: string | null
  readonly role: CompanyMemberRole
  readonly status: InvitationStatus
  readonly expiresAt: Date
  readonly createdAt: Date
}

export interface UserPreferencesDetail {
  readonly userId: string
  readonly activeCompanyId: string | null
  readonly shipmentUpdatesEmail: boolean
  readonly billingUpdatesEmail: boolean
  readonly marketingOptIn: boolean
  readonly timezone: string
  readonly updatedAt: Date
}

export interface AuditEntryDetail {
  readonly id: string
  readonly companyId: string | null
  readonly actorId: string | null
  readonly action: string
  readonly resourceType: string
  readonly resourceId: string | null
  readonly requestId: string | null
  readonly metadata: unknown
  readonly createdAt: Date
}

export interface DeletionRequestDetail {
  readonly id: string
  readonly userId: string | null
  readonly email: string
  readonly source: "web_settings" | "mobile_settings" | "web_public"
  readonly status: "requested" | "blocked_sole_admin" | "completed"
  readonly reason: string | null
  readonly retainedSummary: string
  readonly handledById: string | null
  readonly resolutionNotes: string | null
  readonly completedAt: Date | null
  readonly createdAt: Date
}

export interface DateIdCursor {
  readonly createdAt: Date
  readonly id: string
}

export interface NameIdCursor {
  readonly name: string
  readonly id: string
}

export interface MemberListCursor {
  readonly role: CompanyMemberRole
  readonly createdAt: Date
  readonly id: string
}

export interface IdentityRepository {
  getUserPreferences(userId: string): Promise<UserPreferencesDetail>
  updateUserPreferences(
    userId: string,
    input: {
      readonly shipmentUpdatesEmail?: boolean
      readonly billingUpdatesEmail?: boolean
      readonly marketingOptIn?: boolean
      readonly timezone?: string
    },
  ): Promise<UserPreferencesDetail>
  setActiveCompany(userId: string, companyId: string | null, requestId: string): Promise<void>
  createCompanyWithAdmin(input: {
    readonly userId: string
    readonly name: string
    readonly legalName?: string | null
    readonly country: string
    readonly addressLine1?: string | null
    readonly city?: string | null
    readonly postalCode?: string | null
    readonly primaryEmail?: string | null
    readonly phone?: string | null
    readonly defaultService: string
    readonly defaultVolume?: string | null
    readonly defaultLane?: string | null
    readonly requestId: string
  }): Promise<CompanyDetail>
  getCompanyById(companyId: string): Promise<CompanyDetail | null>
  updateCompany(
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
      readonly actorId: string
      readonly requestId: string
    },
  ): Promise<CompanyDetail | null>
  getBillingProfile(companyId: string): Promise<BillingProfileDetail | null>
  updateBillingProfile(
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
      readonly actorId: string
      readonly requestId: string
    },
  ): Promise<BillingProfileDetail | null>
  listCompanyMembers(companyId: string): Promise<readonly CompanyMemberDetail[]>
  listCompanyMembersPage(input: {
    readonly companyId: string
    readonly limit: number
    readonly cursor?: MemberListCursor | null
  }): Promise<{
    readonly items: readonly CompanyMemberDetail[]
    readonly nextCursor: string | null
  }>
  updateCompanyMemberRoleAtomic(input: {
    readonly companyId: string
    readonly memberId: string
    readonly role: CompanyMemberRole
    readonly actorId: string
    readonly requestId: string
  }): Promise<CompanyMemberDetail>
  removeCompanyMemberAtomic(input: {
    readonly companyId: string
    readonly memberId: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<void>
  leaveCompanyAtomic(input: {
    readonly companyId: string
    readonly userId: string
    readonly requestId: string
  }): Promise<void>
  closeCompanyAtomic(input: {
    readonly companyId: string
    readonly userId: string
    readonly reason?: string | null
    readonly requestId: string
  }): Promise<CompanyDetail>
  transferCompanyAdminAtomic(input: {
    readonly companyId: string
    readonly fromUserId: string
    readonly toMemberId: string
    readonly requestId: string
  }): Promise<readonly CompanyMemberDetail[]>
  listCompanyInvitations(companyId: string): Promise<readonly InvitationDetail[]>
  listCompanyInvitationsPage(input: {
    readonly companyId: string
    readonly limit: number
    readonly cursor?: DateIdCursor | null
  }): Promise<{ readonly items: readonly InvitationDetail[]; readonly nextCursor: string | null }>
  createCompanyInvitation(input: {
    readonly companyId: string
    readonly email: string
    readonly name?: string | null
    readonly role: CompanyMemberRole
    readonly tokenHash: string
    readonly invitedById: string
    readonly expiresAt: Date
    readonly requestId: string
  }): Promise<InvitationDetail>
  revokeCompanyInvitation(input: {
    readonly companyId: string
    readonly invitationId: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<void>
  findInvitationByTokenHash(tokenHash: string): Promise<InvitationDetail | null>
  acceptInvitationAtomic(input: {
    readonly tokenHash: string
    readonly userId: string
    readonly actorEmail: string
    readonly requestId: string
  }): Promise<InvitationDetail>
  declineInvitationAtomic(input: {
    readonly tokenHash: string
    readonly userId: string
    readonly actorEmail: string
    readonly requestId: string
  }): Promise<InvitationDetail>
  listCustomersByAssignedIds(companyIds: readonly string[]): Promise<readonly CompanyDetail[]>
  listCustomersByAssignedIdsPage(input: {
    readonly companyIds: readonly string[]
    readonly limit: number
    readonly cursor?: NameIdCursor | null
  }): Promise<{ readonly items: readonly CompanyDetail[]; readonly nextCursor: string | null }>
  findSoleAdminCompaniesForUser(
    userId: string,
  ): Promise<readonly { readonly id: string; readonly name: string }[]>
  executeSelfAccountDeletionAtomic(input: {
    readonly userId: string
    readonly source: "web_settings" | "mobile_settings"
    readonly reason?: string | null
    readonly requestId: string
  }): Promise<DeletionRequestDetail>
  createDeletionRequestRecord(input: {
    readonly userId: string | null
    readonly email: string
    readonly source: "web_settings" | "mobile_settings" | "web_public"
    readonly status: "requested" | "blocked_sole_admin" | "completed"
    readonly reason?: string | null
    readonly retainedSummary: string
    readonly requestId: string
  }): Promise<DeletionRequestDetail>
  listDeletionRequestsPage(input: {
    readonly limit: number
    readonly status?: "requested" | "blocked_sole_admin" | "completed"
    readonly cursor?: DateIdCursor | null
  }): Promise<{
    readonly items: readonly DeletionRequestDetail[]
    readonly nextCursor: string | null
  }>
  updateDeletionRequestStatus(input: {
    readonly deletionRequestId: string
    readonly status: "completed"
    readonly resolutionNotes?: string | null
    readonly staffUserId: string
    readonly requestId: string
  }): Promise<DeletionRequestDetail | null>
  listActivityLogs(input: {
    readonly staffRole: StaffRole
    readonly assignedCompanyIds: readonly string[]
    readonly companyId?: string
    readonly limit: number
  }): Promise<readonly AuditEntryDetail[]>
  listActivityLogsPage(input: {
    readonly staffRole: StaffRole
    readonly assignedCompanyIds: readonly string[]
    readonly companyId?: string
    readonly limit: number
    readonly cursor?: DateIdCursor | null
  }): Promise<{ readonly items: readonly AuditEntryDetail[]; readonly nextCursor: string | null }>
  recordAuditEvent(input: {
    readonly companyId?: string | null
    readonly actorId?: string | null
    readonly action: string
    readonly resourceType: string
    readonly resourceId?: string | null
    readonly requestId?: string | null
    readonly metadata?: Record<string, unknown>
  }): Promise<void>
}

export interface FreshIdentityProof {
  readonly currentPassword?: string
  readonly totpCode?: string
}

export interface IdentityReauthenticator {
  assertFreshIdentity(input: {
    readonly actor: ActorSessionContext
    readonly proof: FreshIdentityProof
    readonly requestHeaders?: Headers
  }): Promise<void>
}

export interface RateLimiter {
  consume(input: {
    readonly key: string
    readonly limit: number
    readonly windowSeconds: number
  }): Promise<{ readonly allowed: boolean; readonly remaining: number; readonly resetAt: Date }>
}

export interface InvitationNotifier {
  sendInvitationEmail(input: {
    readonly recipientEmail: string
    readonly recipientName?: string | null
    readonly companyName: string
    readonly role: CompanyMemberRole
    readonly rawToken: string
    readonly expiresAt: Date
  }): Promise<void>
  sendDeletionConfirmationEmail?(input: {
    readonly recipientEmail: string
    readonly source: "web_settings" | "mobile_settings" | "web_public"
    readonly status: "requested" | "blocked_sole_admin" | "completed"
    readonly retainedSummary: string
  }): Promise<void>
}
