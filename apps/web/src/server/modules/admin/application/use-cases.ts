import {
  type ActorSessionContext,
  assertSessionAssured,
  isStaffRole,
} from "../../identity/domain/access"
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../identity/domain/errors"
import {
  assertConfigAdminActor,
  assertFinanceReportActor,
  assertOperationsReportActor,
  assertReportExportActor,
  assertVerifiedStaffTestRecipient,
  calculateRateRulePreview,
  type FinanceReportData,
  type IntegrationConnectionView,
  type NotificationTemplateStatus,
  type NotificationTemplateView,
  type OperationsReportData,
  parseReportDateBounds,
  type RatePreviewResult,
  type RateRuleStatus,
  type RateRuleView,
  renderNotificationTemplate,
  type ReportExportView,
  type ReportType,
  type SanitizedIntegrationEventView,
  selectEffectiveRateRuleVersion,
  type ServiceAreaStatus,
  type ServiceAreaView,
} from "../domain/admin"
import type { AdminRepository, AdminTestEmailSender } from "./ports"

function paginateById<T extends { readonly id: string }>(
  items: readonly T[],
  options?: { readonly limit?: number; readonly cursor?: string },
): { readonly items: readonly T[]; readonly nextCursor: string | null } {
  const limit = Math.min(Math.max(options?.limit ?? 50, 1), 100)
  let startIndex = 0
  if (options?.cursor) {
    try {
      const parsed = JSON.parse(Buffer.from(options.cursor, "base64url").toString("utf8")) as {
        id?: string
      }
      if (!parsed || typeof parsed.id !== "string" || parsed.id.length === 0) {
        throw new Error("bad")
      }
      const idx = items.findIndex((item) => item.id === parsed.id)
      startIndex = idx >= 0 ? idx + 1 : 0
    } catch {
      throw new ValidationError("Invalid pagination cursor.")
    }
  }
  const pageItems = items.slice(startIndex, startIndex + limit)
  const hasMore = startIndex + limit < items.length
  const last = pageItems[pageItems.length - 1]
  const nextCursor =
    hasMore && last
      ? Buffer.from(JSON.stringify({ id: last.id }), "utf8").toString("base64url")
      : null
  return { items: pageItems, nextCursor }
}

export async function listRateRulesForAdmin(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  filters?: { readonly service?: string; readonly status?: RateRuleStatus },
): Promise<readonly RateRuleView[]> {
  assertConfigAdminActor(actor)
  return repo.listRateRules(filters)
}

export async function listRateRulesPageForAdmin(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  options?: {
    readonly service?: string
    readonly status?: RateRuleStatus
    readonly limit?: number
    readonly cursor?: string
  },
): Promise<{ readonly items: readonly RateRuleView[]; readonly nextCursor: string | null }> {
  assertConfigAdminActor(actor)
  const items = await repo.listRateRules({ service: options?.service, status: options?.status })
  return paginateById(items, { limit: options?.limit, cursor: options?.cursor })
}

export async function createRateRuleForAdmin(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly code: string
    readonly name: string
    readonly service: string
    readonly originZone: string
    readonly destinationZone: string
    readonly carrierId?: string | null
    readonly activateImmediately: boolean
    readonly version: {
      readonly currency: string
      readonly baseChargeMinor: number
      readonly perKgMinor: number
      readonly minChargeMinor: number
      readonly fuelSurchargeBps: number
      readonly estimatedMarginBps: number
      readonly effectiveFrom: string
      readonly effectiveTo?: string | null
      readonly notes?: string | null
    }
    readonly requestId: string
  },
): Promise<RateRuleView> {
  const admin = assertConfigAdminActor(actor)
  return repo.createRateRuleAtomic({
    code: input.code,
    name: input.name,
    service: input.service,
    originZone: input.originZone,
    destinationZone: input.destinationZone,
    carrierId: input.carrierId ?? null,
    activateImmediately: input.activateImmediately,
    version: {
      currency: input.version.currency,
      baseChargeMinor: input.version.baseChargeMinor,
      perKgMinor: input.version.perKgMinor,
      minChargeMinor: input.version.minChargeMinor,
      fuelSurchargeBps: input.version.fuelSurchargeBps,
      estimatedMarginBps: input.version.estimatedMarginBps,
      effectiveFrom: new Date(input.version.effectiveFrom),
      effectiveTo: input.version.effectiveTo ? new Date(input.version.effectiveTo) : null,
      notes: input.version.notes ?? null,
    },
    actorId: admin.userId,
    requestId: input.requestId,
  })
}

export async function updateRateRuleForAdmin(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  ruleId: string,
  input: {
    readonly name?: string
    readonly status?: RateRuleStatus
    readonly publishVersionNumber?: number
    readonly activateNewVersion: boolean
    readonly newVersion?: {
      readonly currency: string
      readonly baseChargeMinor: number
      readonly perKgMinor: number
      readonly minChargeMinor: number
      readonly fuelSurchargeBps: number
      readonly estimatedMarginBps: number
      readonly effectiveFrom: string
      readonly effectiveTo?: string | null
      readonly notes?: string | null
    }
    readonly requestId: string
  },
): Promise<RateRuleView> {
  const admin = assertConfigAdminActor(actor)
  return repo.updateRateRuleAtomic({
    ruleId,
    name: input.name,
    status: input.status,
    publishVersionNumber: input.publishVersionNumber,
    activateNewVersion: input.activateNewVersion,
    newVersion: input.newVersion
      ? {
          currency: input.newVersion.currency,
          baseChargeMinor: input.newVersion.baseChargeMinor,
          perKgMinor: input.newVersion.perKgMinor,
          minChargeMinor: input.newVersion.minChargeMinor,
          fuelSurchargeBps: input.newVersion.fuelSurchargeBps,
          estimatedMarginBps: input.newVersion.estimatedMarginBps,
          effectiveFrom: new Date(input.newVersion.effectiveFrom),
          effectiveTo: input.newVersion.effectiveTo ? new Date(input.newVersion.effectiveTo) : null,
          notes: input.newVersion.notes ?? null,
        }
      : undefined,
    actorId: admin.userId,
    requestId: input.requestId,
  })
}

export async function previewRateRuleQuoteForStaff(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly service: string
    readonly originZone: string
    readonly destinationZone: string
    readonly chargeableWeightKg: number
    readonly carrierId?: string | null
    readonly asOf?: string
  },
): Promise<RatePreviewResult> {
  const adminOrOps = assertConfigOrOpsActor(actor)
  void adminOrOps
  const rules = await repo.listRateRules({ service: input.service, status: "active" })
  const asOf = input.asOf ? new Date(input.asOf) : new Date()
  const matched = selectEffectiveRateRuleVersion(rules, {
    service: input.service,
    originZone: input.originZone,
    destinationZone: input.destinationZone,
    carrierId: input.carrierId ?? null,
    asOf,
  })
  if (!matched) {
    throw new NotFoundError("No active effective-dated rate rule matches the requested lane.")
  }
  return calculateRateRulePreview(matched.rule, matched.version, input.chargeableWeightKg)
}

function assertConfigOrOpsActor(actor: ActorSessionContext | null): ActorSessionContext {
  const assured = assertSessionAssured(actor)
  if (assured.staffRole !== "config_admin" && assured.staffRole !== "operations") {
    throw new AuthorizationError("Config administrator or operations permission is required.")
  }
  return assured
}

export async function listServiceAreasForAdmin(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  filters?: { readonly service?: string; readonly status?: ServiceAreaStatus },
): Promise<readonly ServiceAreaView[]> {
  assertConfigAdminActor(actor)
  return repo.listServiceAreas(filters)
}

export async function listServiceAreasPageForAdmin(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  options?: {
    readonly service?: string
    readonly status?: ServiceAreaStatus
    readonly limit?: number
    readonly cursor?: string
  },
): Promise<{ readonly items: readonly ServiceAreaView[]; readonly nextCursor: string | null }> {
  assertConfigAdminActor(actor)
  const items = await repo.listServiceAreas({ service: options?.service, status: options?.status })
  return paginateById(items, { limit: options?.limit, cursor: options?.cursor })
}

export async function createServiceAreaForAdmin(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly code: string
    readonly name: string
    readonly originCountry: string
    readonly originCity?: string | null
    readonly destinationCountry: string
    readonly destinationCity?: string | null
    readonly service: string
    readonly carrierId?: string | null
    readonly leadTimeMinDays: number
    readonly leadTimeMaxDays: number
    readonly status: ServiceAreaStatus
    readonly notes?: string | null
    readonly requestId: string
  },
): Promise<ServiceAreaView> {
  const admin = assertConfigAdminActor(actor)
  return repo.createServiceAreaAtomic({
    code: input.code,
    name: input.name,
    originCountry: input.originCountry,
    originCity: input.originCity ?? null,
    destinationCountry: input.destinationCountry,
    destinationCity: input.destinationCity ?? null,
    service: input.service,
    carrierId: input.carrierId ?? null,
    leadTimeMinDays: input.leadTimeMinDays,
    leadTimeMaxDays: input.leadTimeMaxDays,
    status: input.status,
    notes: input.notes ?? null,
    actorId: admin.userId,
    requestId: input.requestId,
  })
}

export async function updateServiceAreaForAdmin(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  areaId: string,
  input: {
    readonly name?: string
    readonly originCountry?: string
    readonly originCity?: string | null
    readonly destinationCountry?: string
    readonly destinationCity?: string | null
    readonly service?: string
    readonly carrierId?: string | null
    readonly leadTimeMinDays?: number
    readonly leadTimeMaxDays?: number
    readonly status?: ServiceAreaStatus
    readonly notes?: string | null
    readonly requestId: string
  },
): Promise<ServiceAreaView> {
  const admin = assertConfigAdminActor(actor)
  return repo.updateServiceAreaAtomic({
    areaId,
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
    actorId: admin.userId,
    requestId: input.requestId,
  })
}

export async function listNotificationTemplatesForAdmin(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
): Promise<readonly NotificationTemplateView[]> {
  assertConfigAdminActor(actor)
  return repo.listNotificationTemplates()
}

export async function listNotificationTemplatesPageForAdmin(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  options?: { readonly limit?: number; readonly cursor?: string },
): Promise<{
  readonly items: readonly NotificationTemplateView[]
  readonly nextCursor: string | null
}> {
  assertConfigAdminActor(actor)
  const items = await repo.listNotificationTemplates()
  return paginateById(items, options)
}

export async function updateNotificationTemplateForAdmin(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  templateId: string,
  input: {
    readonly name?: string
    readonly description?: string | null
    readonly status?: NotificationTemplateStatus
    readonly publishVersionNumber?: number
    readonly publishDraft: boolean
    readonly draft?: {
      readonly subjectTemplate: string
      readonly bodyTemplate: string
      readonly variables?: readonly string[]
      readonly changeNote?: string | null
    }
    readonly requestId: string
  },
): Promise<NotificationTemplateView> {
  const admin = assertConfigAdminActor(actor)
  return repo.updateNotificationTemplateAtomic({
    templateId,
    name: input.name,
    description: input.description,
    status: input.status,
    publishVersionNumber: input.publishVersionNumber,
    publishDraft: input.publishDraft,
    draft: input.draft
      ? {
          subjectTemplate: input.draft.subjectTemplate,
          bodyTemplate: input.draft.bodyTemplate,
          variables: input.draft.variables,
          changeNote: input.draft.changeNote ?? null,
        }
      : undefined,
    actorId: admin.userId,
    requestId: input.requestId,
  })
}

export async function sendNotificationTemplateTestForAdmin(
  repo: AdminRepository,
  emailSender: AdminTestEmailSender,
  actor: ActorSessionContext | null,
  templateId: string,
  input: {
    readonly recipientEmail: string
    readonly versionNumber?: number
    readonly variables: Readonly<Record<string, string | number | boolean>>
    readonly requestId: string
  },
): Promise<{
  readonly templateKey: string
  readonly versionNumber: number
  readonly recipientEmail: string
  readonly renderedSubject: string
  readonly renderedBody: string
  readonly missingVariables: readonly string[]
}> {
  const admin = assertConfigAdminActor(actor)
  const template = await repo.findNotificationTemplateById(templateId)
  if (!template) {
    throw new NotFoundError("Notification template not found.")
  }
  if (template.status === "archived") {
    throw new ConflictError(
      "Archived notification templates cannot be test-sent.",
      "template_archived",
    )
  }

  const targetVersionNumber = input.versionNumber ?? template.activeVersionNumber
  const version = template.versions.find((item) => item.versionNumber === targetVersionNumber)
  if (!version) {
    throw new NotFoundError("Notification template version not found.")
  }

  const recipient = await repo.findUserForTemplateTest(input.recipientEmail.trim().toLowerCase())
  assertVerifiedStaffTestRecipient(recipient)

  const rendered = renderNotificationTemplate({
    subjectTemplate: version.subjectTemplate,
    bodyTemplate: version.bodyTemplate,
    variables: input.variables,
  })

  await emailSender.sendTestTemplateEmail({
    toEmail: recipient.email,
    subject: `[Template Test: ${template.templateKey} v${version.versionNumber}] ${rendered.subject}`,
    bodyText: rendered.body,
  })

  await repo.recordTemplateTestAudit({
    templateId: template.id,
    templateKey: template.templateKey,
    versionNumber: version.versionNumber,
    recipientUserId: recipient.id,
    recipientEmail: recipient.email,
    actorId: admin.userId,
    requestId: input.requestId,
  })

  return {
    templateKey: template.templateKey,
    versionNumber: version.versionNumber,
    recipientEmail: recipient.email,
    renderedSubject: rendered.subject,
    renderedBody: rendered.body,
    missingVariables: rendered.missingVariables,
  }
}

export async function listIntegrationsForAdmin(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
): Promise<readonly IntegrationConnectionView[]> {
  assertConfigAdminActor(actor)
  return repo.syncAndListIntegrations()
}

export async function listIntegrationEventsForAdmin(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  integrationId: string,
): Promise<{
  readonly integration: IntegrationConnectionView
  readonly events: readonly SanitizedIntegrationEventView[]
}> {
  assertConfigAdminActor(actor)
  const integration = await repo.findIntegrationById(integrationId)
  if (!integration) {
    throw new NotFoundError("Integration connection not found.")
  }
  const events = await repo.listIntegrationEvents(integrationId)
  return { integration, events }
}

export async function retryIntegrationEventForAdmin(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  integrationId: string,
  eventId: string,
  input: { readonly reason?: string; readonly requestId: string },
): Promise<SanitizedIntegrationEventView> {
  const admin = assertConfigAdminActor(actor)
  return repo.retryIntegrationEventAtomic({
    integrationId,
    eventId,
    actorId: admin.userId,
    requestId: input.requestId,
    reason: input.reason,
  })
}

function assertScopedCompanyAccess(
  actor: ActorSessionContext,
  requestedCompanyId?: string,
): readonly string[] {
  if (requestedCompanyId && !actor.staffAssignedCompanyIds.includes(requestedCompanyId)) {
    throw new AuthorizationError("You are not assigned to the requested customer company.")
  }
  return actor.staffAssignedCompanyIds
}

export async function getOperationsReportForStaff(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  filters: {
    readonly from?: string
    readonly to?: string
    readonly companyId?: string
    readonly service?: string
  },
): Promise<OperationsReportData> {
  const ops = assertOperationsReportActor(actor)
  const scopedCompanyIds = assertScopedCompanyAccess(ops, filters.companyId)
  const { fromDate, toDate } = parseReportDateBounds(filters)
  return repo.buildOperationsReport({
    scopedCompanyIds,
    companyId: filters.companyId,
    service: filters.service,
    fromDate,
    toDate,
    fromRaw: filters.from ?? null,
    toRaw: filters.to ?? null,
  })
}

export async function getFinanceReportForStaff(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  filters: {
    readonly from?: string
    readonly to?: string
    readonly companyId?: string
    readonly service?: string
  },
): Promise<FinanceReportData> {
  const finance = assertFinanceReportActor(actor)
  const scopedCompanyIds = assertScopedCompanyAccess(finance, filters.companyId)
  const { fromDate, toDate } = parseReportDateBounds(filters)
  return repo.buildFinanceReport({
    scopedCompanyIds,
    companyId: filters.companyId,
    service: filters.service,
    fromDate,
    toDate,
    fromRaw: filters.from ?? null,
    toRaw: filters.to ?? null,
  })
}

export async function listReportExportsForStaff(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  reportType?: ReportType,
  limit = 25,
): Promise<readonly ReportExportView[]> {
  if (reportType) {
    const staff = assertReportExportActor(actor, reportType)
    return repo.listReportExports({
      reportType,
      scopedCompanyIds: staff.staffAssignedCompanyIds,
      limit: Math.min(Math.max(limit, 1), 100),
    })
  }
  if (actor?.staffRole === "operations") {
    assertOperationsReportActor(actor)
    return repo.listReportExports({
      reportType: "operations",
      scopedCompanyIds: actor.staffAssignedCompanyIds,
      limit: Math.min(Math.max(limit, 1), 100),
    })
  }
  const finance = assertFinanceReportActor(actor)
  return repo.listReportExports({
    reportType: "finance",
    scopedCompanyIds: finance.staffAssignedCompanyIds,
    limit: Math.min(Math.max(limit, 1), 100),
  })
}

export async function listReportExportsPageForStaff(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  options?: { readonly reportType?: ReportType; readonly limit?: number; readonly cursor?: string },
): Promise<{ readonly items: readonly ReportExportView[]; readonly nextCursor: string | null }> {
  const items = await listReportExportsForStaff(repo, actor, options?.reportType, 100)
  return paginateById(items, { limit: options?.limit ?? 25, cursor: options?.cursor })
}

export async function createReportExportForStaff(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  input: {
    readonly reportType: ReportType
    readonly format: string
    readonly from?: string
    readonly to?: string
    readonly companyId?: string
    readonly service?: string
    readonly requestId: string
  },
): Promise<ReportExportView> {
  const staff = assertReportExportActor(actor, input.reportType)
  const scopedCompanyIds = assertScopedCompanyAccess(staff, input.companyId)
  const { fromDate, toDate } = parseReportDateBounds({ from: input.from, to: input.to })
  if (!scopedCompanyIds.length)
    throw new AuthorizationError("Assign a company before exporting reports.")
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000)

  return repo.createReportExportAtomic({
    reportType: input.reportType,
    format: input.format,
    actorId: staff.userId,
    scopedCompanyIds: input.companyId ? [input.companyId] : scopedCompanyIds,
    companyId: input.companyId ?? null,
    filters: {
      from: fromDate ? fromDate.toISOString() : null,
      to: toDate ? toDate.toISOString() : null,
      fromRaw: input.from ?? null,
      toRaw: input.to ?? null,
      companyId: input.companyId ?? null,
      service: input.service ?? null,
    },
    expiresAt,
    requestId: input.requestId,
  })
}

export async function getReportExportForStaff(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  exportId: string,
): Promise<{
  readonly view: ReportExportView
  readonly storageProvider: string | null
  readonly storageAccountId: string | null
  readonly bucket: string | null
  readonly storageKey: string | null
  readonly sha256: string | null
}> {
  const assured = assertSessionAssured(actor)
  if (assured.staffRole !== "operations" && assured.staffRole !== "finance") {
    throw new AuthorizationError(
      "Operations or finance staff permission is required for report exports.",
    )
  }

  const found = await repo.findReportExportById(exportId)
  if (!found) {
    throw new NotFoundError("Report export not found.")
  }

  const staff = assertReportExportActor(assured, found.view.reportType)
  if (
    !found.scopedCompanyIds.length ||
    !found.scopedCompanyIds.every((id) => staff.staffAssignedCompanyIds.includes(id))
  ) {
    throw new AuthorizationError("You do not have access to exports for this company.")
  }

  if (found.view.status === "completed" && found.view.expiresAt.getTime() <= Date.now()) {
    await repo.markReportExportExpired(exportId)
    return {
      view: { ...found.view, status: "expired", downloadPath: null },
      storageProvider: found.storageProvider,
      storageAccountId: found.storageAccountId,
      bucket: found.bucket,
      storageKey: found.storageKey,
      sha256: found.sha256,
    }
  }

  return {
    view: found.view,
    storageProvider: found.storageProvider,
    storageAccountId: found.storageAccountId,
    bucket: found.bucket,
    storageKey: found.storageKey,
    sha256: found.sha256,
  }
}

export async function assertReportExportDownloadableForStaff(
  repo: AdminRepository,
  actor: ActorSessionContext | null,
  exportId: string,
): Promise<{
  readonly view: ReportExportView
  readonly storageProvider: string | null
  readonly storageAccountId: string | null
  readonly bucket: string | null
  readonly storageKey: string
  readonly sha256: string | null
}> {
  const found = await getReportExportForStaff(repo, actor, exportId)
  if (found.view.status === "expired") {
    throw new ConflictError(
      "This report export has expired and can no longer be downloaded.",
      "export_expired",
    )
  }
  if (found.view.status !== "completed" || !found.storageKey) {
    throw new ConflictError("Report export file is not ready yet.", "export_not_ready")
  }
  return {
    view: found.view,
    storageProvider: found.storageProvider,
    storageAccountId: found.storageAccountId,
    bucket: found.bucket,
    storageKey: found.storageKey,
    sha256: found.sha256,
  }
}

export function isAdminOrStaffActor(actor: ActorSessionContext | null): boolean {
  return Boolean(actor && isStaffRole(actor.staffRole))
}
