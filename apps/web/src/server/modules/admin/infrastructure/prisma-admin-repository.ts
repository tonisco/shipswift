import type { Prisma } from "../../../../generated/prisma/client"
import { getServerEnv } from "../../../config/env"
import { getPrismaClient } from "../../../infrastructure/prisma"
import {
  BILLING_EVENT_TYPES,
  resolveInvoiceStatusAfterBalanceChange,
} from "../../billing/domain/billing"
import { COMMUNICATIONS_EVENT_TYPES } from "../../communications/domain/email"
import { DOCUMENT_EVENT_TYPES } from "../../documents/domain/document"
import { FULFILMENT_EVENT_TYPES } from "../../fulfilment/domain/fulfilment"
import { ConflictError, NotFoundError, ValidationError } from "../../identity/domain/errors"
import { QUOTES_EVENT_TYPES } from "../../quotes/domain/quote"
import { SUPPORT_EVENT_TYPES } from "../../support/domain/support"
import type {
  AdminRepository,
  CreateRateRuleRepoInput,
  CreateServiceAreaRepoInput,
  UpdateNotificationTemplateRepoInput,
  UpdateRateRuleRepoInput,
  UpdateServiceAreaRepoInput,
} from "../application/ports"
import {
  ADMIN_EVENT_TYPES,
  assertNonSecretIntegrationMetadata,
  type FinanceReportCurrencySummary,
  type FinanceReportData,
  generateAdminReference,
  type IntegrationConnectionView,
  type IntegrationHealthStatus,
  type NotificationTemplateView,
  type OperationsReportData,
  type RateRuleStatus,
  type RateRuleView,
  type ReportExportView,
  type ReportType,
  roundHours,
  type SanitizedIntegrationEventView,
  sanitizeIntegrationPayload,
  selectEffectiveRateRuleVersion,
  type ServiceAreaStatus,
  type ServiceAreaView,
} from "../domain/admin"

const DEFAULT_INTEGRATION_CATALOG = [
  { providerKey: "resend", name: "Resend Transactional Email", category: "email" },
  { providerKey: "s3", name: "Private Object Storage", category: "storage" },
  { providerKey: "scanner", name: "Malware & File Scanner", category: "scanner" },
  { providerKey: "stripe", name: "Stripe Payments", category: "payment" },
  { providerKey: "paystack", name: "Paystack Payments", category: "payment" },
  { providerKey: "flutterwave", name: "Flutterwave Payments", category: "payment" },
  { providerKey: "carrier_webhook", name: "Inbound Carrier Webhooks", category: "carrier_webhook" },
] as const

function mapRateRule(row: {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly service: string
  readonly originZone: string
  readonly destinationZone: string
  readonly carrierId: string | null
  readonly carrier?: { readonly name: string } | null
  readonly status: "draft" | "active" | "paused" | "archived"
  readonly activeVersionNumber: number | null
  readonly createdAt: Date
  readonly updatedAt: Date
  readonly versions: readonly {
    readonly id: string
    readonly rateRuleId: string
    readonly versionNumber: number
    readonly status: "draft" | "active" | "superseded" | "archived"
    readonly currency: string
    readonly baseChargeMinor: number
    readonly perKgMinor: number
    readonly minChargeMinor: number
    readonly fuelSurchargeBps: number
    readonly estimatedMarginBps: number
    readonly effectiveFrom: Date
    readonly effectiveTo: Date | null
    readonly notes: string | null
    readonly createdById: string
    readonly publishedById: string | null
    readonly publishedAt: Date | null
    readonly createdAt: Date
  }[]
}): RateRuleView {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    service: row.service,
    originZone: row.originZone,
    destinationZone: row.destinationZone,
    carrierId: row.carrierId,
    carrierName: row.carrier?.name ?? null,
    status: row.status,
    activeVersionNumber:
      selectEffectiveRateRuleVersion([{ ...row, carrierName: row.carrier?.name ?? null }], {
        service: row.service,
        originZone: row.originZone,
        destinationZone: row.destinationZone,
        asOf: new Date(),
      })?.version.versionNumber ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    versions: row.versions,
  }
}

function mapServiceArea(row: {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly originCountry: string
  readonly originCity: string | null
  readonly destinationCountry: string
  readonly destinationCity: string | null
  readonly service: string
  readonly carrierId: string | null
  readonly carrier?: { readonly name: string } | null
  readonly leadTimeMinDays: number
  readonly leadTimeMaxDays: number
  readonly status: "active" | "paused" | "archived"
  readonly notes: string | null
  readonly createdAt: Date
  readonly updatedAt: Date
}): ServiceAreaView {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    originCountry: row.originCountry,
    originCity: row.originCity,
    destinationCountry: row.destinationCountry,
    destinationCity: row.destinationCity,
    service: row.service,
    carrierId: row.carrierId,
    carrierName: row.carrier?.name ?? null,
    leadTimeMinDays: row.leadTimeMinDays,
    leadTimeMaxDays: row.leadTimeMaxDays,
    status: row.status,
    notes: row.notes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function mapNotificationTemplate(row: {
  readonly id: string
  readonly templateKey: string
  readonly name: string
  readonly channel: "in_app" | "email"
  readonly description: string | null
  readonly status: "active" | "paused" | "archived"
  readonly activeVersionNumber: number
  readonly updatedAt: Date
  readonly createdAt: Date
  readonly versions: readonly {
    readonly id: string
    readonly templateId: string
    readonly versionNumber: number
    readonly status: "draft" | "published" | "archived"
    readonly subjectTemplate: string
    readonly bodyTemplate: string
    readonly variables: Prisma.JsonValue
    readonly changeNote: string | null
    readonly createdById: string
    readonly publishedById: string | null
    readonly publishedAt: Date | null
    readonly createdAt: Date
  }[]
}): NotificationTemplateView {
  return {
    id: row.id,
    templateKey: row.templateKey,
    name: row.name,
    channel: row.channel,
    description: row.description,
    status: row.status,
    activeVersionNumber: row.activeVersionNumber,
    updatedAt: row.updatedAt,
    createdAt: row.createdAt,
    versions: row.versions.map((v) => ({
      id: v.id,
      templateId: v.templateId,
      versionNumber: v.versionNumber,
      status: v.status,
      subjectTemplate: v.subjectTemplate,
      bodyTemplate: v.bodyTemplate,
      variables: Array.isArray(v.variables)
        ? v.variables.filter((item): item is string => typeof item === "string")
        : [],
      changeNote: v.changeNote,
      createdById: v.createdById,
      publishedById: v.publishedById,
      publishedAt: v.publishedAt,
      createdAt: v.createdAt,
    })),
  }
}

function mapReportExport(row: {
  readonly id: string
  readonly reference: string
  readonly reportType: "operations" | "finance"
  readonly format: string
  readonly status: "pending" | "processing" | "completed" | "failed" | "expired"
  readonly companyId: string | null
  readonly filters: Prisma.JsonValue
  readonly fileName: string | null
  readonly byteSize: number | null
  readonly rowCount: number | null
  readonly errorMessage: string | null
  readonly expiresAt: Date
  readonly completedAt: Date | null
  readonly createdAt: Date
}): ReportExportView {
  const isExpired =
    row.status === "expired" ||
    (row.status === "completed" && row.expiresAt.getTime() <= Date.now())
  return {
    id: row.id,
    reference: row.reference,
    reportType: row.reportType,
    format: row.format,
    status: isExpired && row.status === "completed" ? "expired" : row.status,
    companyId: row.companyId,
    filters:
      row.filters && typeof row.filters === "object" && !Array.isArray(row.filters)
        ? (row.filters as Record<string, unknown>)
        : {},
    fileName: row.fileName,
    byteSize: row.byteSize,
    rowCount: row.rowCount,
    errorMessage: row.errorMessage,
    expiresAt: row.expiresAt,
    completedAt: row.completedAt,
    createdAt: row.createdAt,
    downloadPath:
      row.status === "completed" && !isExpired
        ? `/api/v1/reports/exports/${row.id}/download`
        : null,
  }
}

function deriveLiveProviderState(providerKey: string): {
  readonly configured: boolean
  readonly endpointSummary: string
  readonly defaultHealth: IntegrationHealthStatus
} {
  const env = getServerEnv()
  switch (providerKey) {
    case "resend": {
      const configured = env.EMAIL_PROVIDER === "console" || Boolean(env.RESEND_API_KEY)
      return {
        configured,
        endpointSummary: `provider=${env.EMAIL_PROVIDER} from=${env.EMAIL_FROM}`,
        defaultHealth: configured ? "healthy" : "unconfigured",
      }
    }
    case "s3": {
      const s3Ready = Boolean(
        env.S3_BUCKET && env.S3_REGION && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY,
      )
      const configured = env.STORAGE_PROVIDER === "local" || s3Ready
      return {
        configured,
        endpointSummary:
          env.STORAGE_PROVIDER === "s3"
            ? `s3://${env.S3_BUCKET ?? "unset"} (${env.S3_REGION ?? "region-unset"})`
            : `local private store (${env.LOCAL_STORAGE_DIR ? "custom-dir" : ".data"})`,
        defaultHealth: configured ? "healthy" : "unconfigured",
      }
    }
    case "scanner": {
      const configured =
        env.FILE_SCANNER_MODE === "local" ||
        (env.FILE_SCANNER_MODE === "http" && Boolean(env.FILE_SCANNER_URL))
      return {
        configured,
        endpointSummary: `mode=${env.FILE_SCANNER_MODE ?? "local"}`,
        defaultHealth: configured ? "healthy" : "degraded",
      }
    }
    case "stripe": {
      const configured = Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET)
      return {
        configured,
        endpointSummary: `active_gateway=${env.PAYMENT_PROVIDER}`,
        defaultHealth: configured ? "healthy" : "unconfigured",
      }
    }
    case "paystack": {
      const configured = Boolean(env.PAYSTACK_SECRET_KEY)
      return {
        configured,
        endpointSummary: `active_gateway=${env.PAYMENT_PROVIDER}`,
        defaultHealth: configured ? "healthy" : "unconfigured",
      }
    }
    case "flutterwave": {
      const configured = Boolean(env.FLUTTERWAVE_SECRET_KEY && env.FLUTTERWAVE_WEBHOOK_HASH)
      return {
        configured,
        endpointSummary: `active_gateway=${env.PAYMENT_PROVIDER}`,
        defaultHealth: configured ? "healthy" : "unconfigured",
      }
    }
    case "carrier_webhook": {
      const configured = Boolean(env.CARRIER_WEBHOOK_SECRET && env.CARRIER_WEBHOOK_CARRIER_ID)
      return {
        configured,
        endpointSummary: "/api/v1/webhooks/carriers/{carrier} (HMAC-SHA256)",
        defaultHealth: configured ? "healthy" : "unconfigured",
      }
    }
    default:
      return {
        configured: false,
        endpointSummary: "custom",
        defaultHealth: "unconfigured",
      }
  }
}

function outboxTypesForProvider(providerKey: string): readonly string[] | null {
  switch (providerKey) {
    case "resend":
      return [
        ...Object.values(COMMUNICATIONS_EVENT_TYPES),
        ...Object.values(QUOTES_EVENT_TYPES),
        ...Object.values(FULFILMENT_EVENT_TYPES),
        ...Object.values(BILLING_EVENT_TYPES),
        ...Object.values(DOCUMENT_EVENT_TYPES),
        ...Object.values(SUPPORT_EVENT_TYPES),
      ]
    case "s3":
      return [ADMIN_EVENT_TYPES.GENERATE_REPORT_EXPORT]
    case "carrier_webhook":
      return [ADMIN_EVENT_TYPES.PROCESS_CARRIER_WEBHOOK]
    default:
      return null
  }
}

async function assertCarrierActiveAndSupportsService(
  tx: Prisma.TransactionClient,
  carrierId: string | null,
  service: string,
): Promise<void> {
  if (!carrierId) return
  const carrier = await tx.carrier.findUnique({
    where: { id: carrierId },
    select: { id: true, status: true, service: true },
  })
  if (!carrier) {
    throw new NotFoundError("Assigned carrier was not found.")
  }
  if (carrier.status !== "active") {
    throw new ConflictError(
      "Assigned carrier is inactive and cannot be used for active routing.",
      "carrier_inactive",
    )
  }
  if (carrier.service !== service) {
    throw new ValidationError(`Carrier does not support service '${service}'.`, {
      carrierId: [`Select a carrier operating ${service}.`],
    })
  }
}

export class PrismaAdminRepository implements AdminRepository {
  async listRateRules(filters?: {
    readonly service?: string
    readonly status?: RateRuleStatus
  }): Promise<readonly RateRuleView[]> {
    const prisma = getPrismaClient()
    const rows = await prisma.rateRule.findMany({
      where: {
        ...(filters?.service ? { service: filters.service } : {}),
        ...(filters?.status ? { status: filters.status } : {}),
        ...(filters?.status === "active"
          ? {
              OR: [
                { carrierId: null },
                { carrier: { status: "active" as const, service: filters.service } },
              ],
            }
          : {}),
      },
      include: {
        carrier: { select: { name: true } },
        versions: { orderBy: { versionNumber: "desc" } },
      },
      orderBy: [{ service: "asc" }, { code: "asc" }],
    })
    return rows.map(mapRateRule)
  }

  async createRateRuleAtomic(input: CreateRateRuleRepoInput): Promise<RateRuleView> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const existing = await tx.rateRule.findUnique({ where: { code: input.code } })
      if (existing) {
        throw new ConflictError(
          "A rate rule with that code already exists.",
          "duplicate_rate_rule_code",
        )
      }
      await assertCarrierActiveAndSupportsService(tx, input.carrierId, input.service)

      const now = new Date()
      const created = await tx.rateRule.create({
        data: {
          code: input.code,
          name: input.name,
          service: input.service,
          originZone: input.originZone,
          destinationZone: input.destinationZone,
          carrierId: input.carrierId,
          status: input.activateImmediately ? "active" : "draft",
          activeVersionNumber: input.activateImmediately ? 1 : null,
          createdById: input.actorId,
          versions: {
            create: {
              versionNumber: 1,
              status: input.activateImmediately ? "active" : "draft",
              currency: input.version.currency,
              baseChargeMinor: input.version.baseChargeMinor,
              perKgMinor: input.version.perKgMinor,
              minChargeMinor: input.version.minChargeMinor,
              fuelSurchargeBps: input.version.fuelSurchargeBps,
              estimatedMarginBps: input.version.estimatedMarginBps,
              effectiveFrom: input.version.effectiveFrom,
              effectiveTo: input.version.effectiveTo,
              notes: input.version.notes,
              createdById: input.actorId,
              publishedById: input.activateImmediately ? input.actorId : null,
              publishedAt: input.activateImmediately ? now : null,
            },
          },
        },
        include: {
          carrier: { select: { name: true } },
          versions: { orderBy: { versionNumber: "desc" } },
        },
      })

      await tx.auditEvent.create({
        data: {
          actorId: input.actorId,
          action: "admin.rate_rule_created",
          resourceType: "rate_rule",
          resourceId: created.id,
          requestId: input.requestId,
          metadata: {
            code: created.code,
            service: created.service,
            status: created.status,
            activeVersionNumber: created.activeVersionNumber,
          },
        },
      })

      return mapRateRule(created)
    })
  }

  async updateRateRuleAtomic(input: UpdateRateRuleRepoInput): Promise<RateRuleView> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const existing = await tx.rateRule.findUnique({
        where: { id: input.ruleId },
        include: { versions: { orderBy: { versionNumber: "desc" } } },
      })
      if (!existing) {
        throw new NotFoundError("Rate rule not found.")
      }

      const now = new Date()
      let nextActiveVersionNumber = existing.activeVersionNumber
      let nextStatus = input.status ?? existing.status

      if (input.newVersion) {
        const nextVersionNumber = (existing.versions[0]?.versionNumber ?? 0) + 1
        if (input.activateNewVersion) {
          await tx.rateRuleVersion.updateMany({
            where: { rateRuleId: existing.id, status: "active" },
            data: { status: "superseded" },
          })
          nextActiveVersionNumber = nextVersionNumber
          if (input.status === undefined && existing.status === "draft") {
            nextStatus = "active"
          }
        }
        await tx.rateRuleVersion.create({
          data: {
            rateRuleId: existing.id,
            versionNumber: nextVersionNumber,
            status: input.activateNewVersion ? "active" : "draft",
            currency: input.newVersion.currency,
            baseChargeMinor: input.newVersion.baseChargeMinor,
            perKgMinor: input.newVersion.perKgMinor,
            minChargeMinor: input.newVersion.minChargeMinor,
            fuelSurchargeBps: input.newVersion.fuelSurchargeBps,
            estimatedMarginBps: input.newVersion.estimatedMarginBps,
            effectiveFrom: input.newVersion.effectiveFrom,
            effectiveTo: input.newVersion.effectiveTo,
            notes: input.newVersion.notes,
            createdById: input.actorId,
            publishedById: input.activateNewVersion ? input.actorId : null,
            publishedAt: input.activateNewVersion ? now : null,
          },
        })
      }

      if (input.publishVersionNumber !== undefined) {
        const target = await tx.rateRuleVersion.findUnique({
          where: {
            rateRuleId_versionNumber: {
              rateRuleId: existing.id,
              versionNumber: input.publishVersionNumber,
            },
          },
        })
        if (!target) {
          throw new NotFoundError("Specified rate rule version was not found.")
        }
        await tx.rateRuleVersion.updateMany({
          where: { rateRuleId: existing.id, status: "active" },
          data: { status: "superseded" },
        })
        await tx.rateRuleVersion.update({
          where: { id: target.id },
          data: { status: "active", publishedById: input.actorId, publishedAt: now },
        })
        nextActiveVersionNumber = target.versionNumber
        if (input.status === undefined) {
          nextStatus = "active"
        }
      }

      if (
        input.activateNewVersion ||
        input.publishVersionNumber !== undefined ||
        nextStatus === "active"
      ) {
        await assertCarrierActiveAndSupportsService(tx, existing.carrierId, existing.service)
      }

      const updated = await tx.rateRule.update({
        where: { id: existing.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          status: nextStatus,
          activeVersionNumber: nextActiveVersionNumber,
        },
        include: {
          carrier: { select: { name: true } },
          versions: { orderBy: { versionNumber: "desc" } },
        },
      })

      await tx.auditEvent.create({
        data: {
          actorId: input.actorId,
          action: "admin.rate_rule_updated",
          resourceType: "rate_rule",
          resourceId: updated.id,
          requestId: input.requestId,
          metadata: {
            status: updated.status,
            activeVersionNumber: updated.activeVersionNumber,
            createdNewVersion: Boolean(input.newVersion),
          },
        },
      })

      return mapRateRule(updated)
    })
  }

  async listServiceAreas(filters?: {
    readonly service?: string
    readonly status?: ServiceAreaStatus
  }): Promise<readonly ServiceAreaView[]> {
    const prisma = getPrismaClient()
    const rows = await prisma.serviceArea.findMany({
      where: {
        ...(filters?.service ? { service: filters.service } : {}),
        ...(filters?.status ? { status: filters.status } : {}),
        ...(filters?.status === "active"
          ? {
              OR: [
                { carrierId: null },
                { carrier: { status: "active" as const, service: filters.service } },
              ],
            }
          : {}),
      },
      include: { carrier: { select: { name: true } } },
      orderBy: [{ service: "asc" }, { code: "asc" }],
    })
    return rows.map(mapServiceArea)
  }

  async createServiceAreaAtomic(input: CreateServiceAreaRepoInput): Promise<ServiceAreaView> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const existing = await tx.serviceArea.findUnique({ where: { code: input.code } })
      if (existing) {
        throw new ConflictError(
          "A service area with that code already exists.",
          "duplicate_service_area_code",
        )
      }
      await assertCarrierActiveAndSupportsService(tx, input.carrierId, input.service)
      const created = await tx.serviceArea.create({
        data: {
          code: input.code,
          name: input.name,
          originCountry: input.originCountry,
          originCity: input.originCity,
          destinationCountry: input.destinationCountry,
          destinationCity: input.destinationCity,
          service: input.service,
          carrierId: input.carrierId,
          leadTimeMinDays: input.leadTimeMinDays,
          leadTimeMaxDays: input.leadTimeMaxDays,
          status: input.status,
          notes: input.notes,
          createdById: input.actorId,
          updatedById: input.actorId,
        },
        include: { carrier: { select: { name: true } } },
      })

      await tx.auditEvent.create({
        data: {
          actorId: input.actorId,
          action: "admin.service_area_created",
          resourceType: "service_area",
          resourceId: created.id,
          requestId: input.requestId,
          metadata: { code: created.code, service: created.service, status: created.status },
        },
      })

      return mapServiceArea(created)
    })
  }

  async updateServiceAreaAtomic(input: UpdateServiceAreaRepoInput): Promise<ServiceAreaView> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const existing = await tx.serviceArea.findUnique({ where: { id: input.areaId } })
      if (!existing) {
        throw new NotFoundError("Service area not found.")
      }
      const effectiveCarrierId =
        input.carrierId !== undefined ? input.carrierId : existing.carrierId
      const effectiveService = input.service ?? existing.service
      const effectiveStatus = input.status ?? existing.status
      if (
        effectiveCarrierId &&
        (input.carrierId !== undefined ||
          input.service !== undefined ||
          effectiveStatus === "active")
      ) {
        await assertCarrierActiveAndSupportsService(tx, effectiveCarrierId, effectiveService)
      }

      const nextMin = input.leadTimeMinDays ?? existing.leadTimeMinDays
      const nextMax = input.leadTimeMaxDays ?? existing.leadTimeMaxDays
      if (nextMax < nextMin) {
        throw new ConflictError("leadTimeMaxDays must be greater than or equal to leadTimeMinDays.")
      }

      const updated = await tx.serviceArea.update({
        where: { id: existing.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.originCountry !== undefined ? { originCountry: input.originCountry } : {}),
          ...(input.originCity !== undefined ? { originCity: input.originCity } : {}),
          ...(input.destinationCountry !== undefined
            ? { destinationCountry: input.destinationCountry }
            : {}),
          ...(input.destinationCity !== undefined
            ? { destinationCity: input.destinationCity }
            : {}),
          ...(input.service !== undefined ? { service: input.service } : {}),
          ...(input.carrierId !== undefined ? { carrierId: input.carrierId } : {}),
          ...(input.leadTimeMinDays !== undefined
            ? { leadTimeMinDays: input.leadTimeMinDays }
            : {}),
          ...(input.leadTimeMaxDays !== undefined
            ? { leadTimeMaxDays: input.leadTimeMaxDays }
            : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          updatedById: input.actorId,
        },
        include: { carrier: { select: { name: true } } },
      })

      await tx.auditEvent.create({
        data: {
          actorId: input.actorId,
          action: "admin.service_area_updated",
          resourceType: "service_area",
          resourceId: updated.id,
          requestId: input.requestId,
          metadata: { status: updated.status, service: updated.service },
        },
      })

      return mapServiceArea(updated)
    })
  }

  async listNotificationTemplates(): Promise<readonly NotificationTemplateView[]> {
    const prisma = getPrismaClient()
    const rows = await prisma.notificationTemplate.findMany({
      include: {
        versions: { orderBy: { versionNumber: "desc" } },
      },
      orderBy: [{ templateKey: "asc" }],
    })
    return rows.map(mapNotificationTemplate)
  }

  async findNotificationTemplateById(templateId: string): Promise<NotificationTemplateView | null> {
    const prisma = getPrismaClient()
    const row = await prisma.notificationTemplate.findUnique({
      where: { id: templateId },
      include: {
        versions: { orderBy: { versionNumber: "desc" } },
      },
    })
    return row ? mapNotificationTemplate(row) : null
  }

  async updateNotificationTemplateAtomic(
    input: UpdateNotificationTemplateRepoInput,
  ): Promise<NotificationTemplateView> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const existing = await tx.notificationTemplate.findUnique({
        where: { id: input.templateId },
        include: { versions: { orderBy: { versionNumber: "desc" } } },
      })
      if (!existing) {
        throw new NotFoundError("Notification template not found.")
      }

      const now = new Date()
      let nextActiveVersion = existing.activeVersionNumber

      if (input.draft) {
        const nextVersionNumber = (existing.versions[0]?.versionNumber ?? 0) + 1
        const latestVars =
          input.draft.variables ??
          (Array.isArray(existing.versions[0]?.variables)
            ? existing.versions[0].variables.filter((v): v is string => typeof v === "string")
            : [])
        if (input.publishDraft) {
          await tx.notificationTemplateVersion.updateMany({
            where: { templateId: existing.id, status: "published" },
            data: { status: "archived" },
          })
          nextActiveVersion = nextVersionNumber
        }
        await tx.notificationTemplateVersion.create({
          data: {
            templateId: existing.id,
            versionNumber: nextVersionNumber,
            status: input.publishDraft ? "published" : "draft",
            subjectTemplate: input.draft.subjectTemplate,
            bodyTemplate: input.draft.bodyTemplate,
            variables: [...latestVars],
            changeNote: input.draft.changeNote,
            createdById: input.actorId,
            publishedById: input.publishDraft ? input.actorId : null,
            publishedAt: input.publishDraft ? now : null,
          },
        })
      }

      if (input.publishVersionNumber !== undefined) {
        const target = await tx.notificationTemplateVersion.findUnique({
          where: {
            templateId_versionNumber: {
              templateId: existing.id,
              versionNumber: input.publishVersionNumber,
            },
          },
        })
        if (!target) {
          throw new NotFoundError("Notification template version not found.")
        }
        await tx.notificationTemplateVersion.updateMany({
          where: { templateId: existing.id, status: "published" },
          data: { status: "archived" },
        })
        await tx.notificationTemplateVersion.update({
          where: { id: target.id },
          data: { status: "published", publishedById: input.actorId, publishedAt: now },
        })
        nextActiveVersion = target.versionNumber
      }

      const updated = await tx.notificationTemplate.update({
        where: { id: existing.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          activeVersionNumber: nextActiveVersion,
          updatedById: input.actorId,
        },
        include: { versions: { orderBy: { versionNumber: "desc" } } },
      })

      await tx.auditEvent.create({
        data: {
          actorId: input.actorId,
          action: "admin.notification_template_updated",
          resourceType: "notification_template",
          resourceId: updated.id,
          requestId: input.requestId,
          metadata: {
            templateKey: updated.templateKey,
            status: updated.status,
            activeVersionNumber: updated.activeVersionNumber,
          },
        },
      })

      return mapNotificationTemplate(updated)
    })
  }

  async findUserForTemplateTest(email: string) {
    const prisma = getPrismaClient()
    return prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        name: true,
        email: true,
        emailVerified: true,
        staffRole: true,
        deletedAt: true,
      },
    })
  }

  async recordTemplateTestAudit(input: {
    readonly templateId: string
    readonly templateKey: string
    readonly versionNumber: number
    readonly recipientUserId: string
    readonly recipientEmail: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<void> {
    const prisma = getPrismaClient()
    await prisma.auditEvent.create({
      data: {
        actorId: input.actorId,
        action: "admin.notification_template_tested",
        resourceType: "notification_template",
        resourceId: input.templateId,
        requestId: input.requestId,
        metadata: {
          templateKey: input.templateKey,
          versionNumber: input.versionNumber,
          recipientUserId: input.recipientUserId,
          recipientEmail: input.recipientEmail,
        },
      },
    })
  }

  async syncAndListIntegrations(): Promise<readonly IntegrationConnectionView[]> {
    const prisma = getPrismaClient()
    const now = new Date()

    for (const def of DEFAULT_INTEGRATION_CATALOG) {
      const live = deriveLiveProviderState(def.providerKey)
      await prisma.integrationConnection.upsert({
        where: { providerKey: def.providerKey },
        create: {
          providerKey: def.providerKey,
          name: def.name,
          category: def.category,
          healthStatus: live.defaultHealth,
          endpointSummary: live.endpointSummary,
          lastCheckedAt: now,
          metadata: { configured: live.configured },
        },
        update: {
          name: def.name,
          endpointSummary: live.endpointSummary,
          lastCheckedAt: now,
          ...(live.configured ? {} : { healthStatus: live.defaultHealth }),
        },
      })
    }

    const rows = await prisma.integrationConnection.findMany({
      orderBy: [{ category: "asc" }, { providerKey: "asc" }],
    })

    const failedOutbox = await prisma.outboxEvent.findMany({
      where: { status: "failed" },
      select: { eventType: true },
    })

    return rows.map((row) => {
      const live = deriveLiveProviderState(row.providerKey)
      const matchingTypes = outboxTypesForProvider(row.providerKey)
      const openFailureCount = matchingTypes
        ? failedOutbox.filter((item) => matchingTypes.includes(item.eventType)).length
        : 0
      const rawMetadata =
        row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
          ? (row.metadata as Record<string, unknown>)
          : {}
      assertNonSecretIntegrationMetadata(rawMetadata)

      const computedHealth: IntegrationHealthStatus =
        row.healthStatus === "paused"
          ? "paused"
          : !live.configured
            ? "unconfigured"
            : openFailureCount > 0 || row.healthStatus === "degraded"
              ? "degraded"
              : "healthy"

      return {
        id: row.id,
        providerKey: row.providerKey,
        name: row.name,
        category: row.category,
        healthStatus: computedHealth,
        configured: live.configured,
        endpointSummary: row.endpointSummary ?? live.endpointSummary,
        lastCheckedAt: row.lastCheckedAt,
        lastEventAt: row.lastEventAt,
        lastErrorSummary: row.lastErrorSummary,
        metadata: sanitizeIntegrationPayload({ ...rawMetadata, configured: live.configured }),
        openFailureCount,
      }
    })
  }

  async findIntegrationById(integrationId: string): Promise<IntegrationConnectionView | null> {
    const all = await this.syncAndListIntegrations()
    return all.find((item) => item.id === integrationId) ?? null
  }

  async listIntegrationEvents(
    integrationId: string,
  ): Promise<readonly SanitizedIntegrationEventView[]> {
    const prisma = getPrismaClient()
    const connection = await prisma.integrationConnection.findUnique({
      where: { id: integrationId },
    })
    if (!connection) {
      throw new NotFoundError("Integration connection not found.")
    }

    const outboxTypes = outboxTypesForProvider(connection.providerKey)
    const outboxRows = outboxTypes
      ? await prisma.outboxEvent.findMany({
          where: { eventType: { in: [...outboxTypes] } },
          orderBy: [{ createdAt: "desc" }],
          take: 40,
        })
      : []

    const webhookProviderFilter =
      connection.providerKey === "carrier_webhook"
        ? { startsWith: "carrier:" }
        : connection.providerKey

    const webhookRows = await prisma.webhookEvent.findMany({
      where: { provider: webhookProviderFilter },
      orderBy: [{ receivedAt: "desc" }],
      take: 40,
    })

    const combined: SanitizedIntegrationEventView[] = [
      ...outboxRows.map((row) => ({
        id: row.id,
        source: "outbox" as const,
        providerKey: connection.providerKey,
        eventType: row.eventType,
        aggregateType: row.aggregateType,
        aggregateId: row.aggregateId,
        status: row.status,
        attempts: row.attempts,
        failedAttempts: row.failedAttempts,
        lastError: row.lastError ? "Delivery failed. Check worker logs for details." : null,
        retryable: row.status === "failed",
        occurredAt: row.createdAt,
        processedAt: row.processedAt,
        payloadSummary: sanitizeIntegrationPayload(row.payload),
      })),
      ...webhookRows.map((row) => ({
        id: row.id,
        source: "webhook" as const,
        providerKey: row.provider,
        eventType: row.eventType,
        aggregateType: "webhook_event",
        aggregateId: row.externalEventId,
        status: row.status,
        attempts: 1,
        failedAttempts: row.status === "failed" ? 1 : 0,
        lastError: row.status === "failed" ? "Webhook processing failed; review and retry." : null,
        retryable: connection.providerKey === "carrier_webhook" && row.status === "failed",
        occurredAt: row.receivedAt,
        processedAt: row.processedAt,
        payloadSummary: sanitizeIntegrationPayload(row.payload),
      })),
    ]

    return combined.sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime()).slice(0, 50)
  }

  async retryIntegrationEventAtomic(input: {
    readonly integrationId: string
    readonly eventId: string
    readonly actorId: string
    readonly requestId: string
    readonly reason?: string
  }): Promise<SanitizedIntegrationEventView> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const connection = await tx.integrationConnection.findUnique({
        where: { id: input.integrationId },
      })
      if (!connection) {
        throw new NotFoundError("Integration connection not found.")
      }

      const event = await tx.outboxEvent.findUnique({ where: { id: input.eventId } })
      if (!event) {
        const webhook = await tx.webhookEvent.findUnique({ where: { id: input.eventId } })
        if (!webhook) {
          throw new NotFoundError("Integration outbox or webhook event not found.")
        }
        if (
          connection.providerKey !== "carrier_webhook" ||
          !webhook.provider.startsWith("carrier:")
        ) {
          throw new ConflictError(
            "Only failed carrier webhook events can be retried through this endpoint.",
            "integration_event_mismatch",
          )
        }
        const claimWebhook = await tx.webhookEvent.updateMany({
          where: { id: webhook.id, status: "failed" },
          data: { status: "received", processedAt: null },
        })
        if (claimWebhook.count !== 1) {
          throw new ConflictError(
            "Only failed carrier webhook events can be queued for retry.",
            "event_not_retryable",
          )
        }

        const originalOutbox = await tx.outboxEvent.findFirst({
          where: {
            aggregateType: "webhook_event",
            aggregateId: webhook.id,
            eventType: ADMIN_EVENT_TYPES.PROCESS_CARRIER_WEBHOOK,
          },
          orderBy: [{ createdAt: "desc" }],
        })
        const rawPayload =
          webhook.payload && typeof webhook.payload === "object" && !Array.isArray(webhook.payload)
            ? (webhook.payload as Record<string, unknown>)
            : {}
        const fallbackPayload: Prisma.InputJsonValue = {
          externalEventId: webhook.externalEventId,
          eventType: webhook.eventType,
          shipmentReference:
            typeof rawPayload.shipmentReference === "string"
              ? rawPayload.shipmentReference
              : undefined,
          bookingReference:
            typeof rawPayload.bookingReference === "string"
              ? rawPayload.bookingReference
              : undefined,
          carrierReference:
            typeof rawPayload.carrierReference === "string"
              ? rawPayload.carrierReference
              : undefined,
          status: typeof rawPayload.status === "string" ? rawPayload.status : undefined,
          title: typeof rawPayload.title === "string" ? rawPayload.title : undefined,
          location: typeof rawPayload.location === "string" ? rawPayload.location : undefined,
          notes: typeof rawPayload.notes === "string" ? rawPayload.notes : undefined,
          occurredAt:
            typeof rawPayload.occurredAt === "string"
              ? rawPayload.occurredAt
              : webhook.receivedAt.toISOString(),
          carrierId: webhook.provider.replace(/^carrier:/, ""),
          requestId: input.requestId,
          webhookId: webhook.id,
        }

        await tx.outboxEvent.create({
          data: {
            eventType: ADMIN_EVENT_TYPES.PROCESS_CARRIER_WEBHOOK,
            aggregateType: "webhook_event",
            aggregateId: webhook.id,
            payload: (originalOutbox?.payload ?? fallbackPayload) as Prisma.InputJsonValue,
          },
        })

        const updatedWebhook = await tx.webhookEvent.findUniqueOrThrow({
          where: { id: webhook.id },
        })
        await tx.auditEvent.create({
          data: {
            actorId: input.actorId,
            action: "admin.integration_event_retried",
            resourceType: "webhook_event",
            resourceId: updatedWebhook.id,
            requestId: input.requestId,
            metadata: {
              providerKey: connection.providerKey,
              provider: updatedWebhook.provider,
              eventType: updatedWebhook.eventType,
              reason: input.reason ?? null,
            },
          },
        })

        return {
          id: updatedWebhook.id,
          source: "webhook",
          providerKey: updatedWebhook.provider,
          eventType: updatedWebhook.eventType,
          aggregateType: "webhook_event",
          aggregateId: updatedWebhook.externalEventId,
          status: updatedWebhook.status,
          attempts: 1,
          failedAttempts: 0,
          lastError: null,
          retryable: false,
          occurredAt: updatedWebhook.receivedAt,
          processedAt: updatedWebhook.processedAt,
          payloadSummary: sanitizeIntegrationPayload(updatedWebhook.payload),
        }
      }

      const allowedTypes = outboxTypesForProvider(connection.providerKey)
      if (!allowedTypes || !allowedTypes.includes(event.eventType)) {
        throw new ConflictError(
          "This event does not belong to the selected integration connection.",
          "integration_event_mismatch",
        )
      }

      const claim = await tx.outboxEvent.updateMany({
        where: { id: event.id, status: "failed" },
        data: {
          status: "pending",
          attempts: 0,
          failedAttempts: 0,
          availableAt: new Date(),
          lastError: null,
        },
      })
      if (claim.count !== 1)
        throw new ConflictError(
          "Only failed outbox integration events can be queued for retry.",
          "event_not_retryable",
        )
      const updated = await tx.outboxEvent.findUniqueOrThrow({ where: { id: event.id } })

      await tx.auditEvent.create({
        data: {
          actorId: input.actorId,
          action: "admin.integration_event_retried",
          resourceType: "outbox_event",
          resourceId: updated.id,
          requestId: input.requestId,
          metadata: {
            providerKey: connection.providerKey,
            eventType: updated.eventType,
            aggregateId: updated.aggregateId,
            reason: input.reason ?? null,
          },
        },
      })

      return {
        id: updated.id,
        source: "outbox",
        providerKey: connection.providerKey,
        eventType: updated.eventType,
        aggregateType: updated.aggregateType,
        aggregateId: updated.aggregateId,
        status: updated.status,
        attempts: updated.attempts,
        failedAttempts: updated.failedAttempts,
        lastError: updated.lastError,
        retryable: false,
        occurredAt: updated.createdAt,
        processedAt: updated.processedAt,
        payloadSummary: sanitizeIntegrationPayload(updated.payload),
      }
    })
  }

  async updateIntegrationHealthStatus(input: {
    readonly providerKey: string
    readonly healthStatus: IntegrationHealthStatus
    readonly lastEventAt?: Date
    readonly lastErrorSummary?: string | null
  }): Promise<void> {
    const prisma = getPrismaClient()
    await prisma.integrationConnection.updateMany({
      where: { providerKey: input.providerKey },
      data: {
        healthStatus: input.healthStatus,
        ...(input.lastEventAt ? { lastEventAt: input.lastEventAt } : {}),
        ...(input.lastErrorSummary !== undefined
          ? { lastErrorSummary: input.lastErrorSummary }
          : {}),
      },
    })
  }

  async ingestCarrierWebhookAtomic(input: {
    readonly carrierSlug: string
    readonly externalEventId: string
    readonly eventType: string
    readonly shipmentReference?: string
    readonly bookingReference?: string
    readonly carrierReference?: string
    readonly status?:
      "booked" | "awaiting_pickup" | "in_transit" | "customs_review" | "delivered" | "cancelled"
    readonly title?: string
    readonly location?: string
    readonly notes?: string
    readonly occurredAt: Date
    readonly rawPayload: Record<string, unknown>
    readonly requestId: string
  }) {
    const prisma = getPrismaClient()
    const provider = `carrier:${input.carrierSlug.trim().toLowerCase()}`
    return prisma.$transaction(async (tx) => {
      const { rawPayload, requestId, carrierSlug, occurredAt, ...fields } = input
      const providerAccountId = "default"
      const inserted = await tx.webhookEvent.createMany({
        data: [
          {
            provider,
            providerAccountId,
            externalEventId: input.externalEventId,
            eventType: input.eventType,
            payload: sanitizeIntegrationPayload(rawPayload) as Prisma.InputJsonValue,
            status: "received",
          },
        ],
        skipDuplicates: true,
      })
      const webhookRow = await tx.webhookEvent.findUniqueOrThrow({
        where: {
          provider_providerAccountId_externalEventId: {
            provider,
            providerAccountId,
            externalEventId: input.externalEventId,
          },
        },
      })
      if (!inserted.count)
        return { deduplicated: true, webhookEventId: webhookRow.id, shipmentId: null }
      await tx.outboxEvent.create({
        data: {
          eventType: ADMIN_EVENT_TYPES.PROCESS_CARRIER_WEBHOOK,
          aggregateType: "webhook_event",
          aggregateId: webhookRow.id,
          payload: {
            ...fields,
            occurredAt: occurredAt.toISOString(),
            carrierId: carrierSlug,
            requestId,
            webhookId: webhookRow.id,
          },
        },
      })

      await tx.integrationConnection.upsert({
        where: { providerKey: "carrier_webhook" },
        create: {
          providerKey: "carrier_webhook",
          name: "Inbound Carrier Webhooks",
          category: "carrier_webhook",
          healthStatus: "healthy",
          lastEventAt: new Date(),
          lastCheckedAt: new Date(),
          metadata: { configured: true },
        },
        update: {
          healthStatus: "healthy",
          lastEventAt: new Date(),
          lastErrorSummary: null,
        },
      })

      return {
        deduplicated: false,
        webhookEventId: webhookRow.id,
        shipmentId: null,
      }
    })
  }

  async buildOperationsReport(input: {
    readonly scopedCompanyIds: readonly string[]
    readonly companyId?: string
    readonly service?: string
    readonly fromDate: Date | null
    readonly toDate: Date | null
    readonly fromRaw: string | null
    readonly toRaw: string | null
  }): Promise<OperationsReportData> {
    const prisma = getPrismaClient()
    const targetCompanyIds = input.companyId ? [input.companyId] : [...input.scopedCompanyIds]

    if (targetCompanyIds.length === 0) {
      return {
        generatedAt: new Date(),
        filters: {
          from: input.fromRaw,
          to: input.toRaw,
          companyId: input.companyId ?? null,
          service: input.service ?? null,
        },
        summary: {
          quoteRequestsTotal: 0,
          quotesIssuedCount: 0,
          medianRequestToOfferHours: null,
          rejectedBookingsCount: 0,
          openBookings: [],
          outstandingQuotes: [],
          manualCorrectionRatio: null,
          shipmentCount: 0,
          avgRequestToOfferHours: null,
          bookingsConfirmedCount: 0,
          avgAcceptanceToConfirmationHours: null,
          activeShipmentsCount: 0,
          deliveredShipmentsCount: 0,
          shipmentsRequiringManualCorrection: 0,
          openExceptionsCount: 0,
          overdueConfirmationExceptionsCount: 0,
        },
        byService: [],
        shipmentRows: [],
      }
    }

    const createdAtFilter =
      input.fromDate || input.toDate
        ? {
            ...(input.fromDate ? { gte: input.fromDate } : {}),
            ...(input.toDate ? { lte: input.toDate } : {}),
          }
        : undefined

    const generatedAt = new Date()
    const [quotes, bookings, shipments, exceptions] = await prisma.$transaction(
      [
        prisma.quoteRequest.findMany({
          where: {
            companyId: { in: targetCompanyIds },
            service: input.service,
            submittedAt: { not: null, ...createdAtFilter },
          },
          select: {
            reference: true,
            status: true,
            service: true,
            submittedAt: true,
            versions: {
              where: { issuedAt: { not: null } },
              orderBy: { issuedAt: "asc" },
              take: 1,
              select: { issuedAt: true },
            },
          },
        }),
        prisma.booking.findMany({
          where: {
            companyId: { in: targetCompanyIds },
            ...(input.service ? { service: input.service } : {}),
            ...(createdAtFilter ? { createdAt: createdAtFilter } : {}),
          },
          select: {
            id: true,
            service: true,
            status: true,
            reference: true,
            replacesBookingId: true,
            createdAt: true,
            confirmedAt: true,
            quoteAcceptance: { select: { acceptedAt: true } },
          },
        }),
        prisma.shipment.findMany({
          where: {
            companyId: { in: targetCompanyIds },
            ...(input.service ? { service: input.service } : {}),
            ...(createdAtFilter ? { booking: { createdAt: createdAtFilter } } : {}),
          },
          include: {
            company: { select: { name: true } },
            carrier: { select: { name: true } },
            exceptions: {
              select: {
                id: true,
                exceptionType: true,
                status: true,
                reason: true,
                resolvedAt: true,
              },
            },
            booking: {
              select: {
                changeRequests: {
                  where: { status: "approved" },
                  select: { reason: true, decisionReason: true },
                },
              },
            },
          },
          orderBy: [{ createdAt: "desc" }],
        }),
        prisma.exceptionItem.findMany({
          where: {
            companyId: { in: targetCompanyIds },
            status: { in: ["open", "in_progress"] },
            ...(input.service || createdAtFilter
              ? {
                  OR: [
                    { booking: { service: input.service, createdAt: createdAtFilter } },
                    {
                      shipment: { service: input.service, booking: { createdAt: createdAtFilter } },
                    },
                  ],
                }
              : {}),
          },
          select: { id: true, exceptionType: true },
        }),
      ],
      { isolationLevel: "RepeatableRead" },
    )

    const latencies: number[] = []
    const outstandingQuotes: { reference: string; ageHours: number }[] = []
    const openBookings: { reference: string; ageHours: number }[] = []
    const ageHours = (start: Date) =>
      roundHours(Math.max(0, generatedAt.getTime() - start.getTime()), 1) ?? 0
    for (const quote of quotes) {
      if (!quote.submittedAt) continue
      const issuedAt = quote.versions[0]?.issuedAt
      if (issuedAt && issuedAt >= quote.submittedAt)
        latencies.push(issuedAt.getTime() - quote.submittedAt.getTime())
      else if (quote.status === "submitted" || quote.status === "in_review")
        outstandingQuotes.push({
          reference: quote.reference,
          ageHours: ageHours(quote.submittedAt),
        })
    }
    latencies.sort((a, b) => a - b)
    const offerLatencyCount = latencies.length
    const offerLatencyMs = latencies.reduce((sum, x) => sum + x, 0)
    const medianRequestToOfferHours = offerLatencyCount
      ? roundHours(
          latencies[Math.floor((offerLatencyCount - 1) / 2)]! +
            latencies[Math.floor(offerLatencyCount / 2)]!,
          2,
        )
      : null

    let confirmLatencyMs = 0
    let confirmLatencyCount = 0
    let bookingsConfirmedCount = 0
    for (const booking of bookings) {
      const startAt = booking.replacesBookingId
        ? booking.createdAt
        : booking.quoteAcceptance.acceptedAt
      if (booking.status === "awaiting_carrier_confirmation")
        openBookings.push({
          reference: booking.reference,
          ageHours: ageHours(startAt),
        })
      if (booking.confirmedAt) {
        bookingsConfirmedCount += 1
      }
      if (booking.confirmedAt && startAt && booking.confirmedAt.getTime() >= startAt.getTime()) {
        confirmLatencyMs += booking.confirmedAt.getTime() - startAt.getTime()
        confirmLatencyCount += 1
      }
    }

    const correctionTypes = new Set(["intake_rejection", "delivery_exception", "missed_pickup"])
    const serviceBuckets = new Map<
      string,
      {
        quoteRequests: number
        bookings: number
        shipments: number
        delivered: number
        manualCorrections: number
      }
    >()
    const ensureBucket = (service: string) => {
      const existing = serviceBuckets.get(service)
      if (existing) return existing
      const created = {
        quoteRequests: 0,
        bookings: 0,
        shipments: 0,
        delivered: 0,
        manualCorrections: 0,
      }
      serviceBuckets.set(service, created)
      return created
    }

    for (const quote of quotes) {
      ensureBucket(quote.service).quoteRequests += 1
    }
    for (const booking of bookings) {
      ensureBucket(booking.service).bookings += 1
    }

    let shipmentsRequiringManualCorrection = 0
    let deliveredShipmentsCount = 0
    let activeShipmentsCount = 0

    const shipmentRows = shipments.map((shipment) => {
      const bucket = ensureBucket(shipment.service)
      bucket.shipments += 1
      if (shipment.status === "delivered") {
        deliveredShipmentsCount += 1
        bucket.delivered += 1
      } else if (shipment.status !== "cancelled" && shipment.status !== "rejected_at_intake") {
        activeShipmentsCount += 1
      }

      const openExceptionCount = shipment.exceptions.filter(
        (item) => item.status === "open" || item.status === "in_progress",
      ).length
      const correctionReasons = [
        ...new Set(
          [
            ...shipment.booking.changeRequests.map(
              (change) => change.decisionReason?.trim() || change.reason.trim(),
            ),
            ...shipment.exceptions
              .filter(
                (item) =>
                  item.status === "resolved" &&
                  item.resolvedAt &&
                  correctionTypes.has(item.exceptionType),
              )
              .map((item) => item.reason.trim()),
          ].filter(Boolean),
        ),
      ]
      const manualCorrectionRequired = correctionReasons.length > 0

      if (manualCorrectionRequired) {
        shipmentsRequiringManualCorrection += 1
        bucket.manualCorrections += 1
      }

      return {
        shipmentReference: shipment.reference,
        companyName: shipment.company.name,
        service: shipment.service,
        origin: shipment.origin,
        destination: shipment.destination,
        status: shipment.status,
        carrierName: shipment.carrier?.name ?? null,
        correctionReasons,
        manualCorrectionRequired,
        openExceptionCount,
        createdAt: shipment.createdAt,
      }
    })

    const overdueConfirmationExceptionsCount = exceptions.filter(
      (item) => item.exceptionType === "overdue_carrier_confirmation",
    ).length

    return {
      generatedAt: new Date(),
      filters: {
        from: input.fromRaw,
        to: input.toRaw,
        companyId: input.companyId ?? null,
        service: input.service ?? null,
      },
      summary: {
        quoteRequestsTotal: quotes.length,
        quotesIssuedCount: offerLatencyCount,
        medianRequestToOfferHours,
        openBookings,
        outstandingQuotes,
        rejectedBookingsCount: bookings.filter((b) => b.status === "rejected").length,
        shipmentCount: shipments.length,
        manualCorrectionRatio: shipments.length
          ? shipmentsRequiringManualCorrection / shipments.length
          : null,
        avgRequestToOfferHours: roundHours(offerLatencyMs, offerLatencyCount),
        bookingsConfirmedCount,
        avgAcceptanceToConfirmationHours: roundHours(confirmLatencyMs, confirmLatencyCount),
        activeShipmentsCount,
        deliveredShipmentsCount,
        shipmentsRequiringManualCorrection,
        openExceptionsCount: exceptions.length,
        overdueConfirmationExceptionsCount,
      },
      byService: [...serviceBuckets.entries()].map(([service, stats]) => ({
        service,
        ...stats,
      })),
      shipmentRows,
    }
  }

  async buildFinanceReport(input: {
    readonly scopedCompanyIds: readonly string[]
    readonly companyId?: string
    readonly service?: string
    readonly fromDate: Date | null
    readonly toDate: Date | null
    readonly fromRaw: string | null
    readonly toRaw: string | null
  }): Promise<FinanceReportData> {
    const prisma = getPrismaClient()
    const targetCompanyIds = input.companyId ? [input.companyId] : [...input.scopedCompanyIds]

    if (targetCompanyIds.length === 0) {
      return {
        generatedAt: new Date(),
        filters: {
          from: input.fromRaw,
          to: input.toRaw,
          companyId: input.companyId ?? null,
          service: input.service ?? null,
        },
        summary: {
          totalInvoices: 0,
          openDisputesCount: 0,
          resolvedAdjustedDisputesCount: 0,
          claimsCount: 0,
          refundsSucceededCount: 0,
          currenciesCount: 0,
        },
        byCurrency: [],
        shipmentMarginRows: [],
      }
    }

    const createdAtFilter =
      input.fromDate || input.toDate
        ? {
            ...(input.fromDate ? { gte: input.fromDate } : {}),
            ...(input.toDate ? { lte: input.toDate } : {}),
          }
        : undefined

    // Invoice totals are a cohort of issued invoices. Payments and credits follow
    // those invoices regardless of when the money was recorded.
    const scope = { companyId: { in: targetCompanyIds } }
    const service = input.service ? { service: input.service } : {}
    const issued = {
      status: {
        in: ["issued", "partially_paid", "paid"] as ("issued" | "partially_paid" | "paid")[],
      },
    }
    const [invoices, claims, bookings] = await prisma.$transaction(
      [
        prisma.invoice.findMany({
          where: {
            ...scope,
            ...issued,
            issuedAt: createdAtFilter,
            ...(input.service ? { booking: service } : {}),
          },
          select: {
            status: true,
            currency: true,
            totalMinor: true,
            creditedMinor: true,
            settledMinor: true,
            refundedMinor: true,
            disputes: { select: { status: true } },
            refundRequests: { where: { status: "succeeded" }, select: { id: true } },
          },
        }),
        prisma.claim.count({
          where: {
            ...scope,
            createdAt: createdAtFilter,
            ...(input.service ? { shipment: service } : {}),
          },
        }),
        prisma.booking.findMany({
          where: {
            ...scope,
            ...service,
            status: { notIn: ["rejected", "cancelled"] },
            createdAt: createdAtFilter,
          },
          include: {
            company: { select: { name: true } },
            shipment: { select: { reference: true } },
            invoices: {
              where: { ...issued, ...scope },
              select: {
                currency: true,
                totalMinor: true,
                creditedMinor: true,
                actualCarrierCostMinor: true,
                lines: { where: { kind: "carrier_cost" }, select: { id: true }, take: 1 },
              },
            },
          },
          orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        }),
      ],
      { isolationLevel: "RepeatableRead" },
    )
    const disputes = invoices.flatMap((invoice) => invoice.disputes)
    const currencyMap = new Map<
      string,
      {
        currency: string
        netInvoicedMinor: number
        outstandingMinor: number
        provisionalCount: number
        invoiceCount: number
        totalInvoicedMinor: number
        totalCreditedMinor: number
        totalSettledMinor: number
        totalRefundedMinor: number
        estimatedMarginMinor: number
        actualMarginMinor: number
      }
    >()

    const ensureCurrency = (currency: string) => {
      const code = currency.toUpperCase()
      const existing = currencyMap.get(code)
      if (existing) return existing
      const created = {
        currency: code,
        netInvoicedMinor: 0,
        outstandingMinor: 0,
        provisionalCount: 0,
        invoiceCount: 0,
        totalInvoicedMinor: 0,
        totalCreditedMinor: 0,
        totalSettledMinor: 0,
        totalRefundedMinor: 0,
        estimatedMarginMinor: 0,
        actualMarginMinor: 0,
      }
      currencyMap.set(code, created)
      return created
    }

    let refundsSucceededCount = 0
    for (const invoice of invoices) {
      const bucket = ensureCurrency(invoice.currency)
      bucket.invoiceCount++
      bucket.totalInvoicedMinor += invoice.totalMinor
      bucket.totalCreditedMinor += invoice.creditedMinor
      bucket.totalSettledMinor += invoice.settledMinor
      // A refund of an unmatched payment does not reopen a settled invoice.
      bucket.totalRefundedMinor += invoice.refundedMinor
      refundsSucceededCount += invoice.refundRequests.length
      bucket.netInvoicedMinor += Math.max(0, invoice.totalMinor - invoice.creditedMinor)
      bucket.outstandingMinor += resolveInvoiceStatusAfterBalanceChange({
        ...invoice,
        currentStatus: invoice.status,
      }).remainingBalanceMinor
    }

    const shipmentMarginRows = bookings.map((booking) => {
      const estimatedMarginMinor = booking.agreedSellingMinor - booking.estimatedCostMinor
      const currencyMismatch = booking.invoices.some((i) => i.currency !== booking.currency)
      const billed = booking.invoices.filter((i) => i.currency === booking.currency)
      const actualInvoicedMinor = billed.reduce(
        (sum, i) => sum + Math.max(0, i.totalMinor - i.creditedMinor),
        0,
      )
      const actualCarrierCostMinor = billed.reduce((sum, i) => sum + i.actualCarrierCostMinor, 0)
      const provisionalReason = currencyMismatch
        ? "Invoice currency differs from booking"
        : !billed.length
          ? "Awaiting issued invoice"
          : !billed.some((i) => i.lines.length)
            ? "Awaiting carrier bill"
            : null
      const actualMarginMinor = provisionalReason
        ? null
        : actualInvoicedMinor - actualCarrierCostMinor
      const varianceMinor =
        actualMarginMinor === null ? null : actualMarginMinor - estimatedMarginMinor
      const bucket = ensureCurrency(booking.currency)
      bucket.estimatedMarginMinor += estimatedMarginMinor
      if (actualMarginMinor === null) bucket.provisionalCount++
      else bucket.actualMarginMinor += actualMarginMinor
      return {
        bookingReference: booking.reference,
        shipmentReference: booking.shipment?.reference ?? null,
        companyName: booking.company.name,
        service: booking.service,
        currency: booking.currency,
        agreedSellingMinor: booking.agreedSellingMinor,
        estimatedCostMinor: booking.estimatedCostMinor,
        estimatedMarginMinor,
        actualInvoicedMinor,
        actualCarrierCostMinor,
        actualMarginMinor,
        provisionalReason,
        varianceMinor,
      }
    })

    const byCurrency: FinanceReportCurrencySummary[] = [...currencyMap.values()]
      .sort((a, b) => a.currency.localeCompare(b.currency))
      .map((entry) => {
        return {
          currency: entry.currency,
          invoiceCount: entry.invoiceCount,
          totalInvoicedMinor: entry.totalInvoicedMinor,
          totalCreditedMinor: entry.totalCreditedMinor,
          netInvoicedMinor: entry.netInvoicedMinor,
          totalSettledMinor: entry.totalSettledMinor,
          totalRefundedMinor: entry.totalRefundedMinor,
          outstandingMinor: entry.outstandingMinor,
          provisionalCount: entry.provisionalCount,
          estimatedMarginMinor: entry.estimatedMarginMinor,
          actualMarginMinor: entry.actualMarginMinor,
        }
      })

    return {
      generatedAt: new Date(),
      filters: {
        from: input.fromRaw,
        to: input.toRaw,
        companyId: input.companyId ?? null,
        service: input.service ?? null,
      },
      summary: {
        totalInvoices: invoices.length,
        openDisputesCount: disputes.filter(
          (d) =>
            d.status === "open" || d.status === "under_review" || d.status === "more_info_needed",
        ).length,
        resolvedAdjustedDisputesCount: disputes.filter((d) => d.status === "resolved_adjusted")
          .length,
        claimsCount: claims,
        refundsSucceededCount,
        currenciesCount: byCurrency.length,
      },
      byCurrency,
      shipmentMarginRows,
    }
  }

  async listReportExports(input: {
    readonly reportType?: ReportType
    readonly actorId?: string
    readonly scopedCompanyIds: readonly string[]
    readonly limit: number
  }): Promise<readonly ReportExportView[]> {
    const prisma = getPrismaClient()
    if (!input.scopedCompanyIds.length) return []
    // Check the entire saved scope before pagination, including exports with no company filter.
    const visible = await prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM report_exports
      WHERE cardinality(scoped_company_ids)>0
      AND scoped_company_ids <@ ${[...input.scopedCompanyIds]}::uuid[]
      AND (${input.reportType ?? null}::text IS NULL OR report_type::text=${input.reportType ?? null}::text)
      AND (${input.actorId ?? null}::text IS NULL OR requested_by_id=${input.actorId ?? null}::text)
      ORDER BY created_at DESC, id LIMIT ${input.limit}`
    const rows = await prisma.reportExport.findMany({
      where: { id: { in: visible.map((row) => row.id) } },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    })
    return rows.map(mapReportExport)
  }

  async createReportExportAtomic(input: {
    readonly reportType: ReportType
    readonly format: string
    readonly actorId: string
    readonly scopedCompanyIds: readonly string[]
    readonly companyId: string | null
    readonly filters: Record<string, unknown>
    readonly expiresAt: Date
    readonly requestId: string
  }): Promise<ReportExportView> {
    const prisma = getPrismaClient()
    return prisma.$transaction(async (tx) => {
      const created = await tx.reportExport.create({
        data: {
          reference: generateAdminReference("EXP"),
          reportType: input.reportType,
          format: input.format,
          status: "pending",
          requestedById: input.actorId,
          scopedCompanyIds: [...input.scopedCompanyIds],
          companyId: input.companyId,
          filters: input.filters as Prisma.InputJsonValue,
          expiresAt: input.expiresAt,
        },
      })

      await tx.outboxEvent.create({
        data: {
          eventType: ADMIN_EVENT_TYPES.GENERATE_REPORT_EXPORT,
          aggregateType: "report_export",
          aggregateId: created.id,
          payload: {
            exportId: created.id,
            reportType: input.reportType,
            scopedCompanyIds: [...input.scopedCompanyIds],
            companyId: input.companyId,
            filters: input.filters,
          } as Prisma.InputJsonValue,
        },
      })

      await tx.auditEvent.create({
        data: {
          companyId: input.companyId,
          actorId: input.actorId,
          action: "admin.report_export_requested",
          resourceType: "report_export",
          resourceId: created.id,
          requestId: input.requestId,
          metadata: {
            reference: created.reference,
            reportType: input.reportType,
            companyId: input.companyId,
          },
        },
      })

      return mapReportExport(created)
    })
  }

  async findReportExportById(exportId: string) {
    const prisma = getPrismaClient()
    const row = await prisma.reportExport.findUnique({ where: { id: exportId } })
    if (!row) return null
    return {
      scopedCompanyIds: row.scopedCompanyIds,
      view: mapReportExport(row),
      storageProvider: row.storageProvider,
      storageAccountId: row.storageAccountId,
      bucket: row.bucket,
      storageKey: row.storageKey,
      sha256: row.sha256,
    }
  }

  async markReportExportExpired(exportId: string): Promise<void> {
    const prisma = getPrismaClient()
    await prisma.reportExport.updateMany({
      where: { id: exportId, status: "completed" },
      data: { status: "expired" },
    })
  }
}
