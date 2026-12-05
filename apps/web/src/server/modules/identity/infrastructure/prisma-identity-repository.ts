import type { Prisma } from "../../../../generated/prisma/client"
import { getPrismaClient } from "../../../infrastructure/prisma"
import type {
  AuditEntryDetail,
  BillingProfileDetail,
  CompanyDetail,
  CompanyMemberDetail,
  DateIdCursor,
  DeletionRequestDetail,
  IdentityRepository,
  InvitationDetail,
  MemberListCursor,
  NameIdCursor,
  UserPreferencesDetail,
} from "../application/ports"
import {
  assertActiveAdminRemains,
  assertInvitationAcceptable,
  type CompanyMemberRole,
  type StaffRole,
} from "../domain/access"
import { AuthorizationError, ConflictError, NotFoundError } from "../domain/errors"

function encodeIdentityCursor(payload: Record<string, string>): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")
}

function mapCompany(company: {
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
  readonly status: "active" | "closed"
  readonly createdAt: Date
  readonly updatedAt: Date
}): CompanyDetail {
  return {
    id: company.id,
    name: company.name,
    legalName: company.legalName,
    country: company.country,
    addressLine1: company.addressLine1,
    city: company.city,
    postalCode: company.postalCode,
    primaryEmail: company.primaryEmail,
    phone: company.phone,
    defaultService: company.defaultService,
    defaultVolume: company.defaultVolume,
    defaultLane: company.defaultLane,
    status: company.status,
    createdAt: company.createdAt,
    updatedAt: company.updatedAt,
  }
}

export class PrismaIdentityRepository implements IdentityRepository {
  async getUserPreferences(userId: string): Promise<UserPreferencesDetail> {
    const prisma = getPrismaClient()
    const existing = await prisma.userPreferences.findUnique({ where: { userId } })
    if (existing) {
      return existing
    }

    return prisma.userPreferences.create({
      data: { userId },
    })
  }

  async updateUserPreferences(
    userId: string,
    input: {
      readonly shipmentUpdatesEmail?: boolean
      readonly billingUpdatesEmail?: boolean
      readonly marketingOptIn?: boolean
      readonly timezone?: string
    },
  ): Promise<UserPreferencesDetail> {
    const prisma = getPrismaClient()
    return prisma.userPreferences.upsert({
      where: { userId },
      create: {
        userId,
        shipmentUpdatesEmail: input.shipmentUpdatesEmail ?? true,
        billingUpdatesEmail: input.billingUpdatesEmail ?? true,
        marketingOptIn: input.marketingOptIn ?? false,
        timezone: input.timezone ?? "UTC",
      },
      update: {
        ...(input.shipmentUpdatesEmail !== undefined
          ? { shipmentUpdatesEmail: input.shipmentUpdatesEmail }
          : {}),
        ...(input.billingUpdatesEmail !== undefined
          ? { billingUpdatesEmail: input.billingUpdatesEmail }
          : {}),
        ...(input.marketingOptIn !== undefined ? { marketingOptIn: input.marketingOptIn } : {}),
        ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
      },
    })
  }

  async setActiveCompany(
    userId: string,
    companyId: string | null,
    requestId: string,
  ): Promise<void> {
    const prisma = getPrismaClient()
    await prisma.$transaction(async (tx) => {
      await tx.userPreferences.upsert({
        where: { userId },
        create: { userId, activeCompanyId: companyId },
        update: { activeCompanyId: companyId },
      })

      await tx.auditEvent.create({
        data: {
          companyId,
          actorId: userId,
          action: "identity.active_company_switched",
          resourceType: "company",
          resourceId: companyId,
          requestId,
        },
      })
    })
  }

  async createCompanyWithAdmin(input: {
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
  }): Promise<CompanyDetail> {
    const prisma = getPrismaClient()

    return prisma.$transaction(async (tx) => {
      const company = await tx.company.create({
        data: {
          name: input.name,
          legalName: input.legalName ?? input.name,
          country: input.country,
          addressLine1: input.addressLine1 ?? null,
          city: input.city ?? null,
          postalCode: input.postalCode ?? null,
          primaryEmail: input.primaryEmail ?? null,
          phone: input.phone ?? null,
          defaultService: input.defaultService,
          defaultVolume: input.defaultVolume ?? null,
          defaultLane: input.defaultLane ?? null,
          billingProfile: {
            create: {
              billingName: input.legalName ?? input.name,
              billingEmail: input.primaryEmail ?? "billing@shipswift.example",
              addressLine1: input.addressLine1 ?? null,
              city: input.city ?? null,
              country: input.country,
            },
          },
          memberships: {
            create: {
              userId: input.userId,
              role: "customer_admin",
              status: "active",
            },
          },
        },
      })

      await tx.userPreferences.upsert({
        where: { userId: input.userId },
        create: { userId: input.userId, activeCompanyId: company.id },
        update: { activeCompanyId: company.id },
      })

      await tx.auditEvent.create({
        data: {
          companyId: company.id,
          actorId: input.userId,
          action: "company.created",
          resourceType: "company",
          resourceId: company.id,
          requestId: input.requestId,
          metadata: { name: company.name, country: company.country },
        },
      })

      return mapCompany(company)
    })
  }

  async getCompanyById(companyId: string): Promise<CompanyDetail | null> {
    const prisma = getPrismaClient()
    const company = await prisma.company.findUnique({ where: { id: companyId } })
    return company ? mapCompany(company) : null
  }

  async updateCompany(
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
  ): Promise<CompanyDetail | null> {
    const prisma = getPrismaClient()

    return prisma.$transaction(async (tx) => {
      const existing = await tx.company.findUnique({ where: { id: companyId } })
      if (!existing) {
        return null
      }

      const updated = await tx.company.update({
        where: { id: companyId },
        data: {
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.legalName !== undefined ? { legalName: input.legalName } : {}),
          ...(input.country !== undefined ? { country: input.country.trim() } : {}),
          ...(input.addressLine1 !== undefined ? { addressLine1: input.addressLine1 } : {}),
          ...(input.city !== undefined ? { city: input.city } : {}),
          ...(input.postalCode !== undefined ? { postalCode: input.postalCode } : {}),
          ...(input.primaryEmail !== undefined ? { primaryEmail: input.primaryEmail } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
          ...(input.defaultService !== undefined ? { defaultService: input.defaultService } : {}),
          ...(input.defaultVolume !== undefined ? { defaultVolume: input.defaultVolume } : {}),
          ...(input.defaultLane !== undefined ? { defaultLane: input.defaultLane } : {}),
        },
      })

      await tx.auditEvent.create({
        data: {
          companyId,
          actorId: input.actorId,
          action: "company.updated",
          resourceType: "company",
          resourceId: companyId,
          requestId: input.requestId,
        },
      })

      return mapCompany(updated)
    })
  }

  async getBillingProfile(companyId: string): Promise<BillingProfileDetail | null> {
    const prisma = getPrismaClient()
    return prisma.billingProfile.findUnique({ where: { companyId } })
  }

  async updateBillingProfile(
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
  ): Promise<BillingProfileDetail | null> {
    const prisma = getPrismaClient()

    return prisma.$transaction(async (tx) => {
      const existing = await tx.billingProfile.findUnique({ where: { companyId } })
      if (!existing) {
        return null
      }

      const updated = await tx.billingProfile.update({
        where: { companyId },
        data: {
          ...(input.billingName !== undefined ? { billingName: input.billingName.trim() } : {}),
          ...(input.billingEmail !== undefined ? { billingEmail: input.billingEmail.trim() } : {}),
          ...(input.taxId !== undefined ? { taxId: input.taxId } : {}),
          ...(input.addressLine1 !== undefined ? { addressLine1: input.addressLine1 } : {}),
          ...(input.city !== undefined ? { city: input.city } : {}),
          ...(input.country !== undefined ? { country: input.country.trim() } : {}),
          ...(input.currency !== undefined
            ? { currency: input.currency.trim().toUpperCase() }
            : {}),
          ...(input.paymentTermsDays !== undefined
            ? { paymentTermsDays: input.paymentTermsDays }
            : {}),
        },
      })

      await tx.auditEvent.create({
        data: {
          companyId,
          actorId: input.actorId,
          action: "company.billing_settings_updated",
          resourceType: "billing_profile",
          resourceId: updated.id,
          requestId: input.requestId,
        },
      })

      return updated
    })
  }

  async listCompanyMembers(companyId: string): Promise<readonly CompanyMemberDetail[]> {
    const prisma = getPrismaClient()
    const rows = await prisma.companyMembership.findMany({
      where: { companyId, status: "active" },
      include: { user: true },
      orderBy: [{ role: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    })

    return rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      companyId: row.companyId,
      name: row.user.name,
      email: row.user.email,
      role: row.role,
      status: row.status,
      twoFactorEnabled: Boolean(row.user.twoFactorEnabled),
      createdAt: row.createdAt,
    }))
  }

  async listCompanyMembersPage(input: {
    readonly companyId: string
    readonly limit: number
    readonly cursor?: MemberListCursor | null
  }): Promise<{
    readonly items: readonly CompanyMemberDetail[]
    readonly nextCursor: string | null
  }> {
    const prisma = getPrismaClient()
    const cursor = input.cursor
    const rows = await prisma.companyMembership.findMany({
      where: {
        companyId: input.companyId,
        status: "active",
        ...(cursor
          ? {
              OR: [
                ...(cursor.role === "customer_admin" ? [{ role: "customer_member" as const }] : []),
                { role: cursor.role, createdAt: { gt: cursor.createdAt } },
                { role: cursor.role, createdAt: cursor.createdAt, id: { gt: cursor.id } },
              ],
            }
          : {}),
      },
      include: { user: true },
      orderBy: [{ role: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      take: input.limit + 1,
    })

    const hasMore = rows.length > input.limit
    const pageRows = hasMore ? rows.slice(0, input.limit) : rows
    const last = pageRows[pageRows.length - 1]
    return {
      items: pageRows.map((row) => ({
        id: row.id,
        userId: row.userId,
        companyId: row.companyId,
        name: row.user.name,
        email: row.user.email,
        role: row.role,
        status: row.status,
        twoFactorEnabled: Boolean(row.user.twoFactorEnabled),
        createdAt: row.createdAt,
      })),
      nextCursor:
        hasMore && last
          ? encodeIdentityCursor({
              role: last.role,
              createdAt: last.createdAt.toISOString(),
              id: last.id,
            })
          : null,
    }
  }

  async updateCompanyMemberRoleAtomic(input: {
    readonly companyId: string
    readonly memberId: string
    readonly role: CompanyMemberRole
    readonly actorId: string
    readonly requestId: string
  }): Promise<CompanyMemberDetail> {
    const prisma = getPrismaClient()

    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string; role: CompanyMemberRole }>>`
        SELECT id, role
        FROM company_memberships
        WHERE company_id = ${input.companyId}::uuid
          AND status = 'active'
        FOR UPDATE
      `

      const target = locked.find((row) => row.id === input.memberId)
      if (!target) {
        throw new NotFoundError("Company member not found.")
      }

      if (target.role === "customer_admin" && input.role !== "customer_admin") {
        const adminCount = locked.filter((row) => row.role === "customer_admin").length
        assertActiveAdminRemains(adminCount, true)
      }

      const updated = await tx.companyMembership.update({
        where: { id: input.memberId },
        data: { role: input.role },
        include: { user: true },
      })

      await tx.auditEvent.create({
        data: {
          companyId: input.companyId,
          actorId: input.actorId,
          action: "team.member_role_updated",
          resourceType: "company_membership",
          resourceId: input.memberId,
          requestId: input.requestId,
          metadata: { role: input.role, targetUserId: updated.userId },
        },
      })

      return {
        id: updated.id,
        userId: updated.userId,
        companyId: updated.companyId,
        name: updated.user.name,
        email: updated.user.email,
        role: updated.role,
        status: updated.status,
        twoFactorEnabled: Boolean(updated.user.twoFactorEnabled),
        createdAt: updated.createdAt,
      }
    })
  }

  async removeCompanyMemberAtomic(input: {
    readonly companyId: string
    readonly memberId: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<void> {
    const prisma = getPrismaClient()

    await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; user_id: string; role: CompanyMemberRole }>
      >`
        SELECT id, user_id, role
        FROM company_memberships
        WHERE company_id = ${input.companyId}::uuid
          AND status = 'active'
        FOR UPDATE
      `

      const target = locked.find((row) => row.id === input.memberId)
      if (!target) {
        throw new NotFoundError("Company member not found.")
      }

      const adminCount = locked.filter((row) => row.role === "customer_admin").length
      assertActiveAdminRemains(adminCount, target.role === "customer_admin")

      await tx.companyMembership.update({
        where: { id: input.memberId },
        data: { status: "removed" },
      })

      await tx.userPreferences.updateMany({
        where: { userId: target.user_id, activeCompanyId: input.companyId },
        data: { activeCompanyId: null },
      })

      await tx.auditEvent.create({
        data: {
          companyId: input.companyId,
          actorId: input.actorId,
          action: "team.member_removed",
          resourceType: "company_membership",
          resourceId: input.memberId,
          requestId: input.requestId,
          metadata: { removedUserId: target.user_id },
        },
      })
    })
  }

  async leaveCompanyAtomic(input: {
    readonly companyId: string
    readonly userId: string
    readonly requestId: string
  }): Promise<void> {
    const prisma = getPrismaClient()

    await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; user_id: string; role: CompanyMemberRole }>
      >`
        SELECT id, user_id, role
        FROM company_memberships
        WHERE company_id = ${input.companyId}::uuid
          AND status = 'active'
        FOR UPDATE
      `

      const target = locked.find((row) => row.user_id === input.userId)
      if (!target) {
        throw new NotFoundError("Active company membership not found.")
      }

      const adminCount = locked.filter((row) => row.role === "customer_admin").length
      assertActiveAdminRemains(adminCount, target.role === "customer_admin")

      await tx.companyMembership.update({
        where: { id: target.id },
        data: { status: "left" },
      })

      const replacementCompany = await tx.companyMembership.findFirst({
        where: { userId: input.userId, status: "active", NOT: { companyId: input.companyId } },
        orderBy: { createdAt: "asc" },
      })

      await tx.userPreferences.upsert({
        where: { userId: input.userId },
        create: { userId: input.userId, activeCompanyId: replacementCompany?.companyId ?? null },
        update: { activeCompanyId: replacementCompany?.companyId ?? null },
      })

      await tx.auditEvent.create({
        data: {
          companyId: input.companyId,
          actorId: input.userId,
          action: "team.member_left",
          resourceType: "company_membership",
          resourceId: target.id,
          requestId: input.requestId,
        },
      })
    })
  }

  async closeCompanyAtomic(input: {
    readonly companyId: string
    readonly userId: string
    readonly reason?: string | null
    readonly requestId: string
  }): Promise<CompanyDetail> {
    const prisma = getPrismaClient()

    return prisma.$transaction(async (tx) => {
      const company = await tx.company.findUnique({ where: { id: input.companyId } })
      if (!company) {
        throw new NotFoundError("Company not found.")
      }
      if (company.status === "closed") {
        throw new ConflictError("This company is already closed.", "company_already_closed")
      }

      const locked = await tx.$queryRaw<
        Array<{ id: string; user_id: string; role: CompanyMemberRole }>
      >`
        SELECT id, user_id, role
        FROM company_memberships
        WHERE company_id = ${input.companyId}::uuid
          AND status = 'active'
        FOR UPDATE
      `

      const caller = locked.find(
        (row) => row.user_id === input.userId && row.role === "customer_admin",
      )
      if (!caller) {
        throw new AuthorizationError("Company administrator access is required to close a company.")
      }

      if (locked.some((row) => row.user_id !== input.userId)) {
        throw new ConflictError(
          "Transfer administrator ownership or remove other active members before closing the company.",
          "company_has_other_members",
        )
      }

      const [activeBookings, activeShipments] = await Promise.all([
        tx.booking.count({
          where: {
            companyId: input.companyId,
            status: { in: ["awaiting_carrier_confirmation", "confirmed"] },
          },
        }),
        tx.shipment.count({
          where: {
            companyId: input.companyId,
            status: { in: ["booked", "awaiting_pickup", "in_transit", "customs_review"] },
          },
        }),
      ])

      if (activeBookings > 0 || activeShipments > 0) {
        throw new ConflictError(
          "Complete or cancel active bookings and shipments with operations before closing this company.",
          "active_shipments_block_closure",
        )
      }

      const closed = await tx.company.update({
        where: { id: input.companyId },
        data: { status: "closed" },
      })

      await tx.companyMembership.update({
        where: { id: caller.id },
        data: { status: "left" },
      })

      const replacementCompany = await tx.companyMembership.findFirst({
        where: { userId: input.userId, status: "active", NOT: { companyId: input.companyId } },
        orderBy: { createdAt: "asc" },
      })

      await tx.userPreferences.upsert({
        where: { userId: input.userId },
        create: { userId: input.userId, activeCompanyId: replacementCompany?.companyId ?? null },
        update: { activeCompanyId: replacementCompany?.companyId ?? null },
      })

      await tx.auditEvent.create({
        data: {
          companyId: input.companyId,
          actorId: input.userId,
          action: "company.closed",
          resourceType: "company",
          resourceId: input.companyId,
          requestId: input.requestId,
          metadata: input.reason ? { reason: input.reason } : undefined,
        },
      })

      return mapCompany(closed)
    })
  }

  async transferCompanyAdminAtomic(input: {
    readonly companyId: string
    readonly fromUserId: string
    readonly toMemberId: string
    readonly requestId: string
  }): Promise<readonly CompanyMemberDetail[]> {
    const prisma = getPrismaClient()

    await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; user_id: string; role: CompanyMemberRole }>
      >`
        SELECT id, user_id, role
        FROM company_memberships
        WHERE company_id = ${input.companyId}::uuid
          AND status = 'active'
        FOR UPDATE
      `

      const currentAdmin = locked.find(
        (row) => row.user_id === input.fromUserId && row.role === "customer_admin",
      )
      const recipient = locked.find((row) => row.id === input.toMemberId)
      if (!currentAdmin || !recipient || recipient.user_id === input.fromUserId) {
        throw new ConflictError(
          "Select another active company member to receive administrator ownership.",
          "invalid_admin_transfer_target",
        )
      }

      await tx.companyMembership.update({
        where: { id: recipient.id },
        data: { role: "customer_admin" },
      })

      await tx.companyMembership.update({
        where: { id: currentAdmin.id },
        data: { role: "customer_member" },
      })

      await tx.auditEvent.create({
        data: {
          companyId: input.companyId,
          actorId: input.fromUserId,
          action: "team.admin_transferred",
          resourceType: "company_membership",
          resourceId: recipient.id,
          requestId: input.requestId,
          metadata: { fromUserId: input.fromUserId, toUserId: recipient.user_id },
        },
      })
    })

    return this.listCompanyMembers(input.companyId)
  }

  async listCompanyInvitations(companyId: string): Promise<readonly InvitationDetail[]> {
    const prisma = getPrismaClient()
    const rows = await prisma.companyInvitation.findMany({
      where: { companyId },
      include: { company: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    })

    return rows.map((row) => ({
      id: row.id,
      companyId: row.companyId,
      companyName: row.company.name,
      email: row.email,
      name: row.name,
      role: row.role,
      status:
        row.status === "pending" && row.expiresAt.getTime() <= Date.now() ? "expired" : row.status,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
    }))
  }

  async listCompanyInvitationsPage(input: {
    readonly companyId: string
    readonly limit: number
    readonly cursor?: DateIdCursor | null
  }): Promise<{ readonly items: readonly InvitationDetail[]; readonly nextCursor: string | null }> {
    const prisma = getPrismaClient()
    const cursor = input.cursor
    const rows = await prisma.companyInvitation.findMany({
      where: {
        companyId: input.companyId,
        ...(cursor
          ? {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                { createdAt: cursor.createdAt, id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      include: { company: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: input.limit + 1,
    })

    const hasMore = rows.length > input.limit
    const pageRows = hasMore ? rows.slice(0, input.limit) : rows
    const last = pageRows[pageRows.length - 1]
    return {
      items: pageRows.map((row) => ({
        id: row.id,
        companyId: row.companyId,
        companyName: row.company.name,
        email: row.email,
        name: row.name,
        role: row.role,
        status:
          row.status === "pending" && row.expiresAt.getTime() <= Date.now()
            ? "expired"
            : row.status,
        expiresAt: row.expiresAt,
        createdAt: row.createdAt,
      })),
      nextCursor:
        hasMore && last
          ? encodeIdentityCursor({
              createdAt: last.createdAt.toISOString(),
              id: last.id,
            })
          : null,
    }
  }

  async createCompanyInvitation(input: {
    readonly companyId: string
    readonly email: string
    readonly name?: string | null
    readonly role: CompanyMemberRole
    readonly tokenHash: string
    readonly invitedById: string
    readonly expiresAt: Date
    readonly requestId: string
  }): Promise<InvitationDetail> {
    const prisma = getPrismaClient()

    return prisma.$transaction(async (tx) => {
      await tx.companyInvitation.updateMany({
        where: {
          companyId: input.companyId,
          email: input.email,
          status: "pending",
        },
        data: { status: "revoked" },
      })

      const created = await tx.companyInvitation.create({
        data: {
          companyId: input.companyId,
          email: input.email,
          name: input.name ?? null,
          role: input.role,
          tokenHash: input.tokenHash,
          invitedById: input.invitedById,
          expiresAt: input.expiresAt,
        },
        include: { company: true },
      })

      await tx.auditEvent.create({
        data: {
          companyId: input.companyId,
          actorId: input.invitedById,
          action: "team.invitation_created",
          resourceType: "company_invitation",
          resourceId: created.id,
          requestId: input.requestId,
          metadata: { email: created.email, role: created.role },
        },
      })

      return {
        id: created.id,
        companyId: created.companyId,
        companyName: created.company.name,
        email: created.email,
        name: created.name,
        role: created.role,
        status: created.status,
        expiresAt: created.expiresAt,
        createdAt: created.createdAt,
      }
    })
  }

  async revokeCompanyInvitation(input: {
    readonly companyId: string
    readonly invitationId: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<void> {
    const prisma = getPrismaClient()

    await prisma.$transaction(async (tx) => {
      const updated = await tx.companyInvitation.updateMany({
        where: {
          id: input.invitationId,
          companyId: input.companyId,
          status: "pending",
        },
        data: { status: "revoked", respondedAt: new Date() },
      })

      if (updated.count === 0) {
        throw new NotFoundError("Pending invitation not found.")
      }

      await tx.auditEvent.create({
        data: {
          companyId: input.companyId,
          actorId: input.actorId,
          action: "team.invitation_revoked",
          resourceType: "company_invitation",
          resourceId: input.invitationId,
          requestId: input.requestId,
        },
      })
    })
  }

  async findInvitationByTokenHash(tokenHash: string): Promise<InvitationDetail | null> {
    const prisma = getPrismaClient()
    const row = await prisma.companyInvitation.findUnique({
      where: { tokenHash },
      include: { company: true },
    })

    if (!row) {
      return null
    }

    return {
      id: row.id,
      companyId: row.companyId,
      companyName: row.company.name,
      email: row.email,
      name: row.name,
      role: row.role,
      status: row.status,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
    }
  }

  async acceptInvitationAtomic(input: {
    readonly tokenHash: string
    readonly userId: string
    readonly actorEmail: string
    readonly requestId: string
  }): Promise<InvitationDetail> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const invitation = await tx.companyInvitation.findUnique({
        where: { tokenHash: input.tokenHash },
        include: { company: true },
      })

      if (!invitation) {
        throw new NotFoundError("Invitation was not found.", "invitation_unavailable")
      }

      assertInvitationAcceptable({
        actorEmail: input.actorEmail,
        invitationEmail: invitation.email,
        status: invitation.status,
        expiresAt: invitation.expiresAt,
        now,
      })

      if (invitation.role !== "customer_admin") {
        const locked = await tx.$queryRaw<
          Array<{ id: string; user_id: string; role: CompanyMemberRole }>
        >`
          SELECT id, user_id, role
          FROM company_memberships
          WHERE company_id = ${invitation.companyId}::uuid
            AND status = 'active'
          FOR UPDATE
        `
        const existingTarget = locked.find((row) => row.user_id === input.userId)
        if (existingTarget && existingTarget.role === "customer_admin") {
          const adminCount = locked.filter((row) => row.role === "customer_admin").length
          assertActiveAdminRemains(adminCount, true)
        }
      }

      const claimed = await tx.companyInvitation.updateMany({
        where: {
          id: invitation.id,
          status: "pending",
        },
        data: {
          status: "accepted",
          acceptedById: input.userId,
          respondedAt: now,
        },
      })

      if (claimed.count === 0) {
        throw new ConflictError("This invitation has already been used.", "invitation_unavailable")
      }

      await tx.companyMembership.upsert({
        where: {
          userId_companyId: {
            userId: input.userId,
            companyId: invitation.companyId,
          },
        },
        create: {
          userId: input.userId,
          companyId: invitation.companyId,
          role: invitation.role,
          status: "active",
        },
        update: {
          role: invitation.role,
          status: "active",
        },
      })

      await tx.userPreferences.upsert({
        where: { userId: input.userId },
        create: { userId: input.userId, activeCompanyId: invitation.companyId },
        update: { activeCompanyId: invitation.companyId },
      })

      await tx.auditEvent.create({
        data: {
          companyId: invitation.companyId,
          actorId: input.userId,
          action: "team.invitation_accepted",
          resourceType: "company_invitation",
          resourceId: invitation.id,
          requestId: input.requestId,
          metadata: { role: invitation.role },
        },
      })

      return {
        id: invitation.id,
        companyId: invitation.companyId,
        companyName: invitation.company.name,
        email: invitation.email,
        name: invitation.name,
        role: invitation.role,
        status: "accepted",
        expiresAt: invitation.expiresAt,
        createdAt: invitation.createdAt,
      }
    })
  }

  async declineInvitationAtomic(input: {
    readonly tokenHash: string
    readonly userId: string
    readonly actorEmail: string
    readonly requestId: string
  }): Promise<InvitationDetail> {
    const prisma = getPrismaClient()
    const now = new Date()

    return prisma.$transaction(async (tx) => {
      const invitation = await tx.companyInvitation.findUnique({
        where: { tokenHash: input.tokenHash },
        include: { company: true },
      })

      if (!invitation) {
        throw new NotFoundError("Invitation was not found.", "invitation_unavailable")
      }

      assertInvitationAcceptable({
        actorEmail: input.actorEmail,
        invitationEmail: invitation.email,
        status: invitation.status,
        expiresAt: invitation.expiresAt,
        now,
      })

      const claimed = await tx.companyInvitation.updateMany({
        where: { id: invitation.id, status: "pending" },
        data: {
          status: "declined",
          respondedAt: now,
        },
      })

      if (claimed.count === 0) {
        throw new ConflictError("This invitation is no longer pending.", "invitation_unavailable")
      }

      await tx.auditEvent.create({
        data: {
          companyId: invitation.companyId,
          actorId: input.userId,
          action: "team.invitation_declined",
          resourceType: "company_invitation",
          resourceId: invitation.id,
          requestId: input.requestId,
          metadata: { actorEmail: input.actorEmail },
        },
      })

      return {
        id: invitation.id,
        companyId: invitation.companyId,
        companyName: invitation.company.name,
        email: invitation.email,
        name: invitation.name,
        role: invitation.role,
        status: "declined",
        expiresAt: invitation.expiresAt,
        createdAt: invitation.createdAt,
      }
    })
  }

  async listCustomersByAssignedIds(
    companyIds: readonly string[],
  ): Promise<readonly CompanyDetail[]> {
    if (companyIds.length === 0) {
      return []
    }

    const prisma = getPrismaClient()
    const companies = await prisma.company.findMany({
      where: { id: { in: [...companyIds] } },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    })

    return companies.map(mapCompany)
  }

  async listCustomersByAssignedIdsPage(input: {
    readonly companyIds: readonly string[]
    readonly limit: number
    readonly cursor?: NameIdCursor | null
  }): Promise<{ readonly items: readonly CompanyDetail[]; readonly nextCursor: string | null }> {
    if (input.companyIds.length === 0) {
      return { items: [], nextCursor: null }
    }

    const prisma = getPrismaClient()
    const cursor = input.cursor
    const companies = await prisma.company.findMany({
      where: {
        id: { in: [...input.companyIds] },
        ...(cursor
          ? {
              OR: [{ name: { gt: cursor.name } }, { name: cursor.name, id: { gt: cursor.id } }],
            }
          : {}),
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: input.limit + 1,
    })

    const hasMore = companies.length > input.limit
    const pageRows = hasMore ? companies.slice(0, input.limit) : companies
    const last = pageRows[pageRows.length - 1]
    return {
      items: pageRows.map(mapCompany),
      nextCursor: hasMore && last ? encodeIdentityCursor({ name: last.name, id: last.id }) : null,
    }
  }

  async findSoleAdminCompaniesForUser(
    userId: string,
  ): Promise<readonly { readonly id: string; readonly name: string }[]> {
    const prisma = getPrismaClient()
    const adminMemberships = await prisma.companyMembership.findMany({
      where: { userId, role: "customer_admin", status: "active" },
      include: { company: true },
    })

    const soleCompanies: Array<{ readonly id: string; readonly name: string }> = []
    for (const membership of adminMemberships) {
      if (membership.company.status === "closed") {
        continue
      }

      const otherAdminCount = await prisma.companyMembership.count({
        where: {
          companyId: membership.companyId,
          role: "customer_admin",
          status: "active",
          NOT: { userId },
        },
      })

      if (otherAdminCount === 0) {
        soleCompanies.push({ id: membership.company.id, name: membership.company.name })
      }
    }

    return soleCompanies
  }

  async executeSelfAccountDeletionAtomic(input: {
    readonly userId: string
    readonly source: "web_settings" | "mobile_settings"
    readonly reason?: string | null
    readonly requestId: string
  }): Promise<DeletionRequestDetail> {
    const prisma = getPrismaClient()
    const now = new Date()
    const retainedSummary =
      "Company-owned operational records and immutable security/billing audit logs remain retained. Personal identity fields, credentials, and active sessions were removed."

    return prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: input.userId } })
      if (!user || user.deletedAt !== null) {
        throw new NotFoundError("Account not found.")
      }

      const memberships = await tx.companyMembership.findMany({
        where: { userId: input.userId, status: "active" },
        include: { company: true },
        orderBy: { companyId: "asc" },
      })

      for (const membership of memberships) {
        if (membership.company.status === "closed") {
          continue
        }
        const locked = await tx.$queryRaw<
          Array<{ id: string; user_id: string; role: CompanyMemberRole }>
        >`
          SELECT id, user_id, role
          FROM company_memberships
          WHERE company_id = ${membership.companyId}::uuid
            AND status = 'active'
          FOR UPDATE
        `
        const actorIsAdmin = locked.some(
          (row) => row.user_id === input.userId && row.role === "customer_admin",
        )
        if (!actorIsAdmin) {
          continue
        }
        const adminCount = locked.filter((row) => row.role === "customer_admin").length
        if (adminCount <= 1) {
          throw new ConflictError(
            `Transfer administrator ownership for ${membership.company.name} before deleting your account.`,
            "sole_admin_transfer_required",
          )
        }
      }

      const request = await tx.accountDeletionRequest.create({
        data: {
          userId: input.userId,
          email: user.email,
          source: input.source,
          status: "completed",
          reason: input.reason ?? null,
          retainedSummary,
          completedAt: now,
        },
      })

      await tx.companyMembership.updateMany({
        where: { userId: input.userId, status: "active" },
        data: { status: "left" },
      })

      await tx.session.deleteMany({ where: { userId: input.userId } })
      await tx.twoFactor.deleteMany({ where: { userId: input.userId } })
      await tx.account.updateMany({
        where: { userId: input.userId },
        data: {
          accessToken: null,
          refreshToken: null,
          idToken: null,
          password: null,
        },
      })

      await tx.user.update({
        where: { id: input.userId },
        data: {
          name: "Deleted User",
          email: `deleted+${input.userId}@deleted.shipswift.invalid`,
          emailVerified: false,
          image: null,
          twoFactorEnabled: false,
          deletedAt: now,
        },
      })

      await tx.auditEvent.create({
        data: {
          actorId: input.userId,
          action: "account.deletion_completed",
          resourceType: "user",
          resourceId: input.userId,
          requestId: input.requestId,
          metadata: { source: input.source },
        },
      })

      return request
    })
  }

  async createDeletionRequestRecord(input: {
    readonly userId: string | null
    readonly email: string
    readonly source: "web_settings" | "mobile_settings" | "web_public"
    readonly status: "requested" | "blocked_sole_admin" | "completed"
    readonly reason?: string | null
    readonly retainedSummary: string
    readonly requestId: string
  }): Promise<DeletionRequestDetail> {
    const prisma = getPrismaClient()

    return prisma.$transaction(async (tx) => {
      const record = await tx.accountDeletionRequest.create({
        data: {
          userId: input.userId,
          email: input.email,
          source: input.source,
          status: input.status,
          reason: input.reason ?? null,
          retainedSummary: input.retainedSummary,
        },
      })

      await tx.auditEvent.create({
        data: {
          actorId: input.userId,
          action: `account.deletion_${input.status}`,
          resourceType: "account_deletion_request",
          resourceId: record.id,
          requestId: input.requestId,
          metadata: { source: input.source },
        },
      })

      return record
    })
  }

  async listDeletionRequestsPage(input: {
    readonly limit: number
    readonly status?: "requested" | "blocked_sole_admin" | "completed"
    readonly cursor?: DateIdCursor | null
  }): Promise<{
    readonly items: readonly DeletionRequestDetail[]
    readonly nextCursor: string | null
  }> {
    const prisma = getPrismaClient()
    const cursor = input.cursor
    const rows = await prisma.accountDeletionRequest.findMany({
      where: {
        ...(input.status ? { status: input.status } : {}),
        ...(cursor
          ? {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                { createdAt: cursor.createdAt, id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: input.limit + 1,
    })

    const hasMore = rows.length > input.limit
    const pageRows = hasMore ? rows.slice(0, input.limit) : rows
    const last = pageRows[pageRows.length - 1]
    return {
      items: pageRows,
      nextCursor:
        hasMore && last
          ? encodeIdentityCursor({ createdAt: last.createdAt.toISOString(), id: last.id })
          : null,
    }
  }

  async updateDeletionRequestStatus(input: {
    readonly deletionRequestId: string
    readonly status: "completed"
    readonly resolutionNotes?: string | null
    readonly staffUserId: string
    readonly requestId: string
  }): Promise<DeletionRequestDetail | null> {
    const prisma = getPrismaClient()
    const now = new Date()
    return prisma.$transaction(async (tx) => {
      const existing = await tx.accountDeletionRequest.findUnique({
        where: { id: input.deletionRequestId },
      })
      if (!existing) {
        return null
      }

      const updated = await tx.accountDeletionRequest.update({
        where: { id: input.deletionRequestId },
        data: {
          status: input.status,
          handledById: input.staffUserId,
          resolutionNotes: input.resolutionNotes ?? existing.resolutionNotes,
          completedAt: existing.completedAt ?? now,
        },
      })

      await tx.auditEvent.create({
        data: {
          actorId: input.staffUserId,
          action: "account.deletion_completed_by_staff",
          resourceType: "account_deletion_request",
          resourceId: updated.id,
          requestId: input.requestId,
          metadata: {
            targetEmail: updated.email,
            source: updated.source,
            resolutionNotes: updated.resolutionNotes,
          },
        },
      })

      return updated
    })
  }

  async listActivityLogs(input: {
    readonly staffRole: StaffRole
    readonly assignedCompanyIds: readonly string[]
    readonly companyId?: string
    readonly limit: number
  }): Promise<readonly AuditEntryDetail[]> {
    const page = await this.listActivityLogsPage({ ...input, cursor: null })
    return page.items
  }

  async listActivityLogsPage(input: {
    readonly staffRole: StaffRole
    readonly assignedCompanyIds: readonly string[]
    readonly companyId?: string
    readonly limit: number
    readonly cursor?: DateIdCursor | null
  }): Promise<{ readonly items: readonly AuditEntryDetail[]; readonly nextCursor: string | null }> {
    const prisma = getPrismaClient()

    const scopeWhere: Prisma.AuditEventWhereInput = input.companyId
      ? { companyId: input.companyId }
      : input.staffRole === "config_admin"
        ? {}
        : {
            OR: [
              { companyId: { in: [...input.assignedCompanyIds] } },
              { resourceType: "public_inquiry" },
            ],
          }

    const cursor = input.cursor
    const where: Prisma.AuditEventWhereInput = cursor
      ? {
          AND: [
            scopeWhere,
            {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                { createdAt: cursor.createdAt, id: { lt: cursor.id } },
              ],
            },
          ],
        }
      : scopeWhere

    const rows = await prisma.auditEvent.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: input.limit + 1,
    })

    const hasMore = rows.length > input.limit
    const pageRows = hasMore ? rows.slice(0, input.limit) : rows
    const last = pageRows[pageRows.length - 1]
    return {
      items: pageRows,
      nextCursor:
        hasMore && last
          ? encodeIdentityCursor({ createdAt: last.createdAt.toISOString(), id: last.id })
          : null,
    }
  }

  async recordAuditEvent(input: {
    readonly companyId?: string | null
    readonly actorId?: string | null
    readonly action: string
    readonly resourceType: string
    readonly resourceId?: string | null
    readonly requestId?: string | null
    readonly metadata?: Record<string, unknown>
  }): Promise<void> {
    const prisma = getPrismaClient()
    await prisma.auditEvent.create({
      data: {
        companyId: input.companyId ?? null,
        actorId: input.actorId ?? null,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId ?? null,
        requestId: input.requestId ?? null,
        metadata: (input.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    })
  }
}
