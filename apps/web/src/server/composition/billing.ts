import type { BillingRepository } from "../modules/billing/application/ports"
import { getBillingDashboardSummaryForActor } from "../modules/billing/application/use-cases"
import { PrismaBillingRepository } from "../modules/billing/infrastructure/prisma-billing-repository"
import { getDocumentDashboardSummaryForActor } from "../modules/documents/application/use-cases"
import type { ActorSessionContext } from "../modules/identity/domain/access"
import { getSupportDashboardSummaryForActor } from "../modules/support/application/use-cases"
import { createDocumentsRepo } from "./documents"
import { createSupportRepo } from "./support"

export * from "./payment-gateways"

export function createBillingRepo(): BillingRepository {
  return new PrismaBillingRepository()
}

export interface DashboardCurrencyTotal {
  readonly currency: string
  readonly outstandingMinor: number
  readonly invoiceCount: number
}

export interface DocumentsAndBillingDashboardSummary {
  readonly documentsAwaitingReview: number
  readonly documentsQuarantined: number
  readonly openInvoices: number
  readonly outstandingInvoiceMinor: number | null
  readonly outstandingByCurrency: readonly DashboardCurrencyTotal[]
  readonly openClaims: number
  readonly openDisputes: number
  readonly openTickets: number
  readonly pendingPayments: number
  readonly openRefunds: number
}

export async function getDocumentsAndBillingDashboardSummaryForActor(
  actor: ActorSessionContext | null,
): Promise<DocumentsAndBillingDashboardSummary> {
  if (!actor || actor.staffRole === "config_admin") {
    return {
      documentsAwaitingReview: 0,
      documentsQuarantined: 0,
      openInvoices: 0,
      outstandingInvoiceMinor: 0,
      outstandingByCurrency: [],
      openClaims: 0,
      openDisputes: 0,
      openTickets: 0,
      pendingPayments: 0,
      openRefunds: 0,
    }
  }

  const [docSummary, billingSummary, supportSummary] = await Promise.all([
    getDocumentDashboardSummaryForActor(createDocumentsRepo(), actor),
    getBillingDashboardSummaryForActor(createBillingRepo(), actor),
    getSupportDashboardSummaryForActor(createSupportRepo(), actor),
  ])

  const outstandingInvoiceMinor =
    billingSummary.outstandingByCurrency.length === 0
      ? 0
      : billingSummary.outstandingByCurrency.length === 1
        ? billingSummary.outstandingByCurrency[0]!.outstandingMinor
        : null

  return {
    documentsAwaitingReview: docSummary.documentsAwaitingReview,
    documentsQuarantined: docSummary.documentsQuarantined,
    openInvoices: billingSummary.openInvoices,
    outstandingInvoiceMinor,
    outstandingByCurrency: billingSummary.outstandingByCurrency,
    openClaims: billingSummary.openClaims,
    openDisputes: billingSummary.openDisputes,
    openTickets: supportSummary.openTickets,
    pendingPayments: billingSummary.pendingPayments,
    openRefunds: billingSummary.openRefunds,
  }
}
