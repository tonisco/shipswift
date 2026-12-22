import { redirect } from "next/navigation"

import { createAdminRepo } from "@/server/composition/admin"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import {
  getFinanceReportForStaff,
  getOperationsReportForStaff,
  listIntegrationsForAdmin,
  listNotificationTemplatesForAdmin,
  listRateRulesForAdmin,
  listReportExportsPageForStaff,
  listServiceAreasForAdmin,
} from "@/server/modules/admin/application/use-cases"
import { listCarriersPageForActor } from "@/server/modules/fulfilment/application/use-cases"
import { AuthorizationError } from "@/server/modules/identity/domain/errors"

import {
  AdminCarriersView,
  AdminIntegrationsView,
  AdminNotificationTemplatesView,
  AdminRateRulesView,
  AdminServiceAreasView,
} from "./admin-config-views"
import { AdminReportsView } from "./admin-reports-views"
import { PortalPageFrame } from "./portal-page-frame"

async function runAdminPortalRead<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof AuthorizationError) {
      redirect("/access-denied")
    }
    throw error
  }
}

export function PortalAdminCarriersPage() {
  return (
    <PortalPageFrame
      portal="admin"
      nextPath="/admin/carriers"
      title="Carriers"
      subtitle="Manage partner carriers, modes, dispatch contacts, and operational availability."
      render={async (actor) => {
        const result = await runAdminPortalRead(() =>
          listCarriersPageForActor(createFulfilmentRepo(), actor, { limit: 100 }),
        )
        return (
          <AdminCarriersView
            initialCarriers={result.items.map((c) => ({
              id: c.id,
              name: c.name,
              service: c.service,
              contactEmail: c.contactEmail,
              status: c.status,
              createdAt: c.createdAt.toISOString(),
            }))}
          />
        )
      }}
    />
  )
}

export function PortalAdminRateRulesPage() {
  return (
    <PortalPageFrame
      portal="admin"
      nextPath="/admin/rate-rules"
      title="Rate rules & pricing versions"
      subtitle="Configure effective-dated pricing schedules and preview lane estimates without changing issued quotes."
      render={async (actor) => {
        const [rules, carriersPage] = await runAdminPortalRead(() =>
          Promise.all([
            listRateRulesForAdmin(createAdminRepo(), actor),
            listCarriersPageForActor(createFulfilmentRepo(), actor, { limit: 100 }),
          ]),
        )
        return (
          <AdminRateRulesView
            initialRules={rules.map((r) => ({
              id: r.id,
              code: r.code,
              name: r.name,
              service: r.service,
              originZone: r.originZone,
              destinationZone: r.destinationZone,
              carrierId: r.carrierId,
              carrierName: r.carrierName,
              status: r.status,
              activeVersionNumber: r.activeVersionNumber,
              versions: r.versions.map((v) => ({
                id: v.id,
                versionNumber: v.versionNumber,
                status: v.status,
                currency: v.currency,
                baseChargeMinor: v.baseChargeMinor,
                perKgMinor: v.perKgMinor,
                minChargeMinor: v.minChargeMinor,
                fuelSurchargeBps: v.fuelSurchargeBps,
                estimatedMarginBps: v.estimatedMarginBps,
                effectiveFrom: v.effectiveFrom.toISOString(),
                effectiveTo: v.effectiveTo ? v.effectiveTo.toISOString() : null,
                notes: v.notes,
              })),
            }))}
            carriers={carriersPage.items.map((c) => ({
              id: c.id,
              name: c.name,
              service: c.service,
              contactEmail: c.contactEmail,
              status: c.status,
              createdAt: c.createdAt.toISOString(),
            }))}
          />
        )
      }}
    />
  )
}

export function PortalAdminServiceAreasPage() {
  return (
    <PortalPageFrame
      portal="admin"
      nextPath="/admin/service-areas"
      title="Service areas"
      subtitle="Define covered shipping lanes, lead times, and corridor availability."
      render={async (actor) => {
        const [areas, carriersPage] = await runAdminPortalRead(() =>
          Promise.all([
            listServiceAreasForAdmin(createAdminRepo(), actor),
            listCarriersPageForActor(createFulfilmentRepo(), actor, { limit: 100 }),
          ]),
        )
        return (
          <AdminServiceAreasView
            initialAreas={areas.map((a) => ({
              id: a.id,
              code: a.code,
              name: a.name,
              originCountry: a.originCountry,
              originCity: a.originCity,
              destinationCountry: a.destinationCountry,
              destinationCity: a.destinationCity,
              service: a.service,
              carrierId: a.carrierId,
              carrierName: a.carrierName,
              leadTimeMinDays: a.leadTimeMinDays,
              leadTimeMaxDays: a.leadTimeMaxDays,
              status: a.status,
              notes: a.notes,
            }))}
            carriers={carriersPage.items.map((c) => ({
              id: c.id,
              name: c.name,
              service: c.service,
              contactEmail: c.contactEmail,
              status: c.status,
              createdAt: c.createdAt.toISOString(),
            }))}
          />
        )
      }}
    />
  )
}

export function PortalAdminNotificationTemplatesPage() {
  return (
    <PortalPageFrame
      portal="admin"
      nextPath="/admin/notification-templates"
      title="Notification templates"
      subtitle="Manage versioned notification copy and run controlled tests to verified staff recipients."
      render={async (actor) => {
        const templates = await runAdminPortalRead(() =>
          listNotificationTemplatesForAdmin(createAdminRepo(), actor),
        )
        return (
          <AdminNotificationTemplatesView
            initialTemplates={templates.map((t) => ({
              id: t.id,
              templateKey: t.templateKey,
              name: t.name,
              channel: t.channel,
              description: t.description,
              status: t.status,
              activeVersionNumber: t.activeVersionNumber,
              versions: t.versions.map((v) => ({
                id: v.id,
                versionNumber: v.versionNumber,
                status: v.status,
                subjectTemplate: v.subjectTemplate,
                bodyTemplate: v.bodyTemplate,
                variables: v.variables,
                changeNote: v.changeNote,
                publishedAt: v.publishedAt ? v.publishedAt.toISOString() : null,
              })),
            }))}
          />
        )
      }}
    />
  )
}

export function PortalAdminIntegrationsPage() {
  return (
    <PortalPageFrame
      portal="admin"
      nextPath="/admin/integrations"
      title="Integration health"
      subtitle="Inspect provider readiness, sanitized webhook/outbox events, and safely requeue failed deliveries."
      render={async (actor) => {
        const integrations = await runAdminPortalRead(() =>
          listIntegrationsForAdmin(createAdminRepo(), actor),
        )
        return (
          <AdminIntegrationsView
            initialIntegrations={integrations.map((item) => ({
              id: item.id,
              providerKey: item.providerKey,
              name: item.name,
              category: item.category,
              healthStatus: item.healthStatus,
              configured: item.configured,
              endpointSummary: item.endpointSummary,
              lastCheckedAt: item.lastCheckedAt ? item.lastCheckedAt.toISOString() : null,
              lastEventAt: item.lastEventAt ? item.lastEventAt.toISOString() : null,
              lastErrorSummary: item.lastErrorSummary,
              openFailureCount: item.openFailureCount,
            }))}
          />
        )
      }}
    />
  )
}

export function PortalAdminReportsPage() {
  return (
    <PortalPageFrame
      portal="admin"
      nextPath="/admin/reports"
      title="Reports & exports"
      subtitle="Role-scoped operational SLA telemetry, financial margin reconciliation, and private CSV exports."
      render={async (actor) => {
        if (actor.staffRole !== "operations" && actor.staffRole !== "finance") {
          redirect("/access-denied")
        }

        const repo = createAdminRepo()
        if (actor.staffRole === "operations") {
          const [report, exportsPage] = await runAdminPortalRead(() =>
            Promise.all([
              getOperationsReportForStaff(repo, actor, {}),
              listReportExportsPageForStaff(repo, actor, { reportType: "operations", limit: 25 }),
            ]),
          )
          return (
            <AdminReportsView
              staffRole="operations"
              operationsReport={{
                generatedAt: report.generatedAt.toISOString(),
                summary: report.summary,
                byService: report.byService,
                shipmentRows: report.shipmentRows.map((row) => ({
                  ...row,
                  createdAt: row.createdAt.toISOString(),
                })),
              }}
              financeReport={null}
              initialExports={exportsPage.items.map((e) => ({
                id: e.id,
                reference: e.reference,
                reportType: e.reportType,
                format: e.format,
                status: e.status,
                fileName: e.fileName,
                byteSize: e.byteSize,
                rowCount: e.rowCount,
                errorMessage: e.errorMessage,
                expiresAt: e.expiresAt.toISOString(),
                completedAt: e.completedAt ? e.completedAt.toISOString() : null,
                createdAt: e.createdAt.toISOString(),
                downloadPath: e.downloadPath,
              }))}
              initialNextCursor={exportsPage.nextCursor}
            />
          )
        }

        const [report, exportsPage] = await runAdminPortalRead(() =>
          Promise.all([
            getFinanceReportForStaff(repo, actor, {}),
            listReportExportsPageForStaff(repo, actor, { reportType: "finance", limit: 25 }),
          ]),
        )
        return (
          <AdminReportsView
            staffRole="finance"
            operationsReport={null}
            financeReport={{
              generatedAt: report.generatedAt.toISOString(),
              summary: report.summary,
              byCurrency: report.byCurrency,
              shipmentMarginRows: report.shipmentMarginRows,
            }}
            initialExports={exportsPage.items.map((e) => ({
              id: e.id,
              reference: e.reference,
              reportType: e.reportType,
              format: e.format,
              status: e.status,
              fileName: e.fileName,
              byteSize: e.byteSize,
              rowCount: e.rowCount,
              errorMessage: e.errorMessage,
              expiresAt: e.expiresAt.toISOString(),
              completedAt: e.completedAt ? e.completedAt.toISOString() : null,
              createdAt: e.createdAt.toISOString(),
              downloadPath: e.downloadPath,
            }))}
            initialNextCursor={exportsPage.nextCursor}
          />
        )
      }}
    />
  )
}
