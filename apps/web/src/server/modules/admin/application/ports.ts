import type {
  FinanceReportData,
  IntegrationConnectionView,
  IntegrationHealthStatus,
  NotificationTemplateStatus,
  NotificationTemplateView,
  OperationsReportData,
  RateRuleStatus,
  RateRuleView,
  ReportExportView,
  ReportType,
  SanitizedIntegrationEventView,
  ServiceAreaStatus,
  ServiceAreaView,
} from "../domain/admin"

export interface CreateRateRuleRepoInput {
  readonly code: string
  readonly name: string
  readonly service: string
  readonly originZone: string
  readonly destinationZone: string
  readonly carrierId: string | null
  readonly activateImmediately: boolean
  readonly version: {
    readonly currency: string
    readonly baseChargeMinor: number
    readonly perKgMinor: number
    readonly minChargeMinor: number
    readonly fuelSurchargeBps: number
    readonly estimatedMarginBps: number
    readonly effectiveFrom: Date
    readonly effectiveTo: Date | null
    readonly notes: string | null
  }
  readonly actorId: string
  readonly requestId: string
}

export interface UpdateRateRuleRepoInput {
  readonly ruleId: string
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
    readonly effectiveFrom: Date
    readonly effectiveTo: Date | null
    readonly notes: string | null
  }
  readonly actorId: string
  readonly requestId: string
}

export interface CreateServiceAreaRepoInput {
  readonly code: string
  readonly name: string
  readonly originCountry: string
  readonly originCity: string | null
  readonly destinationCountry: string
  readonly destinationCity: string | null
  readonly service: string
  readonly carrierId: string | null
  readonly leadTimeMinDays: number
  readonly leadTimeMaxDays: number
  readonly status: ServiceAreaStatus
  readonly notes: string | null
  readonly actorId: string
  readonly requestId: string
}

export interface UpdateServiceAreaRepoInput {
  readonly areaId: string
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
  readonly actorId: string
  readonly requestId: string
}

export interface UpdateNotificationTemplateRepoInput {
  readonly templateId: string
  readonly name?: string
  readonly description?: string | null
  readonly status?: NotificationTemplateStatus
  readonly publishVersionNumber?: number
  readonly publishDraft: boolean
  readonly draft?: {
    readonly subjectTemplate: string
    readonly bodyTemplate: string
    readonly variables?: readonly string[]
    readonly changeNote: string | null
  }
  readonly actorId: string
  readonly requestId: string
}

export interface AdminRepository {
  listRateRules(filters?: {
    readonly service?: string
    readonly status?: RateRuleStatus
  }): Promise<readonly RateRuleView[]>
  createRateRuleAtomic(input: CreateRateRuleRepoInput): Promise<RateRuleView>
  updateRateRuleAtomic(input: UpdateRateRuleRepoInput): Promise<RateRuleView>

  listServiceAreas(filters?: {
    readonly service?: string
    readonly status?: ServiceAreaStatus
  }): Promise<readonly ServiceAreaView[]>
  createServiceAreaAtomic(input: CreateServiceAreaRepoInput): Promise<ServiceAreaView>
  updateServiceAreaAtomic(input: UpdateServiceAreaRepoInput): Promise<ServiceAreaView>

  listNotificationTemplates(): Promise<readonly NotificationTemplateView[]>
  findNotificationTemplateById(templateId: string): Promise<NotificationTemplateView | null>
  updateNotificationTemplateAtomic(
    input: UpdateNotificationTemplateRepoInput,
  ): Promise<NotificationTemplateView>
  findUserForTemplateTest(email: string): Promise<{
    readonly id: string
    readonly name: string
    readonly email: string
    readonly emailVerified: boolean
    readonly staffRole: string
    readonly deletedAt: Date | null
  } | null>
  recordTemplateTestAudit(input: {
    readonly templateId: string
    readonly templateKey: string
    readonly versionNumber: number
    readonly recipientUserId: string
    readonly recipientEmail: string
    readonly actorId: string
    readonly requestId: string
  }): Promise<void>

  syncAndListIntegrations(): Promise<readonly IntegrationConnectionView[]>
  findIntegrationById(integrationId: string): Promise<IntegrationConnectionView | null>
  listIntegrationEvents(integrationId: string): Promise<readonly SanitizedIntegrationEventView[]>
  retryIntegrationEventAtomic(input: {
    readonly integrationId: string
    readonly eventId: string
    readonly actorId: string
    readonly requestId: string
    readonly reason?: string
  }): Promise<SanitizedIntegrationEventView>
  updateIntegrationHealthStatus(input: {
    readonly providerKey: string
    readonly healthStatus: IntegrationHealthStatus
    readonly lastEventAt?: Date
    readonly lastErrorSummary?: string | null
  }): Promise<void>

  ingestCarrierWebhookAtomic(input: {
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
  }): Promise<{
    readonly deduplicated: boolean
    readonly webhookEventId: string
    readonly shipmentId: string | null
  }>

  buildOperationsReport(input: {
    readonly scopedCompanyIds: readonly string[]
    readonly companyId?: string
    readonly service?: string
    readonly fromDate: Date | null
    readonly toDate: Date | null
    readonly fromRaw: string | null
    readonly toRaw: string | null
  }): Promise<OperationsReportData>

  buildFinanceReport(input: {
    readonly scopedCompanyIds: readonly string[]
    readonly companyId?: string
    readonly service?: string
    readonly fromDate: Date | null
    readonly toDate: Date | null
    readonly fromRaw: string | null
    readonly toRaw: string | null
  }): Promise<FinanceReportData>

  listReportExports(input: {
    readonly reportType?: ReportType
    readonly actorId?: string
    readonly scopedCompanyIds: readonly string[]
    readonly limit: number
  }): Promise<readonly ReportExportView[]>
  createReportExportAtomic(input: {
    readonly reportType: ReportType
    readonly format: string
    readonly actorId: string
    readonly scopedCompanyIds: readonly string[]
    readonly companyId: string | null
    readonly filters: Record<string, unknown>
    readonly expiresAt: Date
    readonly requestId: string
  }): Promise<ReportExportView>
  findReportExportById(exportId: string): Promise<{
    readonly scopedCompanyIds: readonly string[]
    readonly view: ReportExportView
    readonly storageProvider: string | null
    readonly storageAccountId: string | null
    readonly bucket: string | null
    readonly storageKey: string | null
    readonly sha256: string | null
  } | null>
  markReportExportExpired(exportId: string): Promise<void>
}

export interface AdminTestEmailSender {
  sendTestTemplateEmail(input: {
    readonly toEmail: string
    readonly subject: string
    readonly bodyText: string
  }): Promise<void>
}
