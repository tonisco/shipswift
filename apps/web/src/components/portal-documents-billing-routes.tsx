import { notFound, redirect } from "next/navigation"
import { Suspense } from "react"

import { createBillingRepo } from "@/server/composition/billing"
import { createDocumentsRepo } from "@/server/composition/documents"
import { createFulfilmentRepo } from "@/server/composition/fulfilment"
import { createIdentityRepo } from "@/server/composition/identity"
import { createSupportRepo } from "@/server/composition/support"
import {
  getActiveLossPolicyForActor,
  getClaimForActor,
  getDisputeForActor,
  getInvoiceForActor,
  getReceiptForActor,
  listClaimsForActor,
  listDisputesForActor,
  listInvoicesForActor,
  listPaymentAttemptsForInvoiceForActor,
  listRefundsForActor,
} from "@/server/modules/billing/application/use-cases"
import type { InvoiceStatus } from "@/server/modules/billing/domain/billing"
import {
  getDocumentForActor,
  listDocumentsForActor,
} from "@/server/modules/documents/application/use-cases"
import type {
  DocumentCategory,
  DocumentReviewStatus,
} from "@/server/modules/documents/domain/document"
import { listShipmentsForActor } from "@/server/modules/fulfilment/application/use-cases"
import { listCustomersForStaff } from "@/server/modules/identity/application/use-cases"
import type { ActorSessionContext } from "@/server/modules/identity/domain/access"
import { AuthorizationError, NotFoundError } from "@/server/modules/identity/domain/errors"
import {
  getSupportTicketForActor,
  listSupportTicketsForActor,
} from "@/server/modules/support/application/use-cases"

import { InvoiceDetailView, InvoicesDirectoryView, ReceiptDetailView } from "./billing-views"
import { DocumentDetailView, DocumentsDirectoryView, DocumentUploadView } from "./documents-views"
import { PortalPageFrame } from "./portal-page-frame"
import {
  ClaimDetailView,
  ClaimsDirectoryView,
  InvoiceDisputeDetailView,
  InvoiceDisputesDirectoryView,
  SupportTicketDetailView,
  SupportTicketsDirectoryView,
} from "./support-claims-views"

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const SUSPENSE_FALLBACK = (
  <div className="flex min-h-screen items-center justify-center bg-surface text-sm font-medium text-muted-foreground">
    Loading workspace...
  </div>
)

function assertRouteUuid(value: string): void {
  if (!UUID_REGEX.test(value)) {
    notFound()
  }
}

function getDefaultUtcDate(offsetDays = 0): string {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + offsetDays)
  return date.toISOString().slice(0, 10)
}

async function runPortalRead<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof AuthorizationError) {
      redirect("/access-denied")
    }
    if (error instanceof NotFoundError) {
      notFound()
    }
    throw error
  }
}

async function resolveCompanyAndShipmentOptions(actor: ActorSessionContext) {
  const isStaff = actor.staffRole === "operations" || actor.staffRole === "finance"
  const [companies, shipmentsPage] = await Promise.all([
    isStaff
      ? runPortalRead(() => listCustomersForStaff(createIdentityRepo(), actor)).then((list) =>
          list.map((c) => ({ id: c.id, name: c.name })),
        )
      : Promise.resolve(
          actor.memberships
            .filter((m) => m.status === "active")
            .map((m) => ({ id: m.companyId, name: m.companyName })),
        ),
    runPortalRead(() => listShipmentsForActor(createFulfilmentRepo(), actor, { limit: 100 })),
  ])

  const shipments = shipmentsPage.items.map((s) => ({
    id: s.id,
    reference: s.reference,
    companyId: s.companyId,
  }))

  return { companies, shipments }
}

async function PortalDocumentsInner({
  portal,
  searchParams,
}: {
  readonly portal: "client" | "admin"
  readonly searchParams: Promise<{ q?: string; reviewStatus?: string; category?: string }>
}) {
  const { q, reviewStatus, category } = await searchParams
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/documents`}
      title="Documents"
      subtitle="Upload, scan, review, and download private shipping and billing records."
      render={async (actor) => {
        const page = await runPortalRead(() =>
          listDocumentsForActor(createDocumentsRepo(), actor, {
            search: q?.trim() || undefined,
            reviewStatus: (reviewStatus?.trim() || undefined) as DocumentReviewStatus | undefined,
            category: (category?.trim() || undefined) as DocumentCategory | undefined,
            limit: 50,
          }),
        )
        return (
          <DocumentsDirectoryView
            portal={portal}
            initialDocuments={page.items}
            initialNextCursor={page.nextCursor}
            initialQuery={q}
            initialStatus={reviewStatus}
            initialCategory={category}
          />
        )
      }}
    />
  )
}

export function PortalDocumentsPage(props: {
  readonly portal: "client" | "admin"
  readonly searchParams: Promise<{ q?: string; reviewStatus?: string; category?: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalDocumentsInner {...props} />
    </Suspense>
  )
}

async function PortalDocumentUploadInner({
  portal,
  searchParams,
}: {
  readonly portal: "client" | "admin"
  readonly searchParams: Promise<{
    companyId?: string
    shipmentId?: string
    bookingId?: string
    invoiceId?: string
    claimId?: string
    ticketId?: string
  }>
}) {
  const params = await searchParams
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/documents/upload`}
      title="Upload document"
      subtitle="Authorize private storage upload and run security scanning before release."
      render={async (actor) => {
        if (actor.staffRole === "config_admin") {
          redirect("/access-denied")
        }
        const { companies, shipments } = await resolveCompanyAndShipmentOptions(actor)
        return (
          <DocumentUploadView
            portal={portal}
            companies={companies}
            shipments={shipments}
            defaultCompanyId={params.companyId ?? actor.activeCompanyId ?? companies[0]?.id}
            defaultShipmentId={params.shipmentId}
            defaultBookingId={params.bookingId}
            defaultInvoiceId={params.invoiceId}
            defaultClaimId={params.claimId}
            defaultTicketId={params.ticketId}
          />
        )
      }}
    />
  )
}

export function PortalDocumentUploadPage(props: {
  readonly portal: "client" | "admin"
  readonly searchParams: Promise<{
    companyId?: string
    shipmentId?: string
    bookingId?: string
    invoiceId?: string
    claimId?: string
    ticketId?: string
  }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalDocumentUploadInner {...props} />
    </Suspense>
  )
}

async function PortalDocumentDetailInner({
  portal,
  params,
}: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ documentId: string }>
}) {
  const { documentId } = await params
  assertRouteUuid(documentId)
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/documents/${documentId}`}
      title="Document detail"
      subtitle="Version scan history, private download links, and compliance review."
      render={async (actor) => {
        const doc = await runPortalRead(() =>
          getDocumentForActor(createDocumentsRepo(), actor, documentId),
        )
        const canReview = portal === "admin" && actor.staffRole === "operations"
        return <DocumentDetailView portal={portal} initialDocument={doc} canReview={canReview} />
      }}
    />
  )
}

export function PortalDocumentDetailPage(props: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ documentId: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalDocumentDetailInner {...props} />
    </Suspense>
  )
}

async function PortalInvoicesInner({
  portal,
  searchParams,
}: {
  readonly portal: "client" | "admin"
  readonly searchParams: Promise<{ q?: string; status?: string }>
}) {
  const { q, status } = await searchParams
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/invoices`}
      title="Invoices"
      subtitle="Customer billing statements, payment balances, and verified settlements."
      render={async (actor) => {
        const defaultDueDate = getDefaultUtcDate(14)
        const canCreateInvoice = portal === "admin" && actor.staffRole === "finance"
        const [page, options] = await Promise.all([
          runPortalRead(() =>
            listInvoicesForActor(createBillingRepo(), actor, {
              search: q?.trim() || undefined,
              status: (status?.trim() || undefined) as InvoiceStatus | undefined,
              limit: 50,
            }),
          ),
          canCreateInvoice
            ? resolveCompanyAndShipmentOptions(actor)
            : Promise.resolve({ companies: [], shipments: [] }),
        ])

        return (
          <InvoicesDirectoryView
            portal={portal}
            initialInvoices={page.items}
            initialNextCursor={page.nextCursor}
            initialQuery={q}
            initialStatus={status}
            canCreateInvoice={canCreateInvoice}
            companies={options.companies}
            shipments={options.shipments}
            defaultDueDate={defaultDueDate}
          />
        )
      }}
    />
  )
}

export function PortalInvoicesPage(props: {
  readonly portal: "client" | "admin"
  readonly searchParams: Promise<{ q?: string; status?: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalInvoicesInner {...props} />
    </Suspense>
  )
}

async function PortalInvoiceDetailInner({
  portal,
  params,
}: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ invoiceId: string }>
}) {
  const { invoiceId } = await params
  assertRouteUuid(invoiceId)
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/invoices/${invoiceId}`}
      title="Invoice detail"
      subtitle="Immutable line items, BillingProfile snapshot, settlements, and receipts."
      render={async (actor) => {
        const defaultSettlementDate = getDefaultUtcDate(0)
        const billingRepo = createBillingRepo()
        const [invoice, paymentAttempts, refundsPage] = await Promise.all([
          runPortalRead(() => getInvoiceForActor(billingRepo, actor, invoiceId)),
          runPortalRead(() => listPaymentAttemptsForInvoiceForActor(billingRepo, actor, invoiceId)),
          runPortalRead(() => listRefundsForActor(billingRepo, actor, { invoiceId, limit: 25 })),
        ])
        const canManageFinance = portal === "admin" && actor.staffRole === "finance"
        const canApproveCustomerAdjustment = portal === "client" && actor.staffRole === "none"
        return (
          <InvoiceDetailView
            portal={portal}
            initialInvoice={invoice}
            initialPaymentAttempts={paymentAttempts}
            initialRefunds={refundsPage.items}
            canManageFinance={canManageFinance}
            canApproveCustomerAdjustment={canApproveCustomerAdjustment}
            defaultSettlementDate={defaultSettlementDate}
          />
        )
      }}
    />
  )
}

export function PortalInvoiceDetailPage(props: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ invoiceId: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalInvoiceDetailInner {...props} />
    </Suspense>
  )
}

async function PortalReceiptDetailInner({
  portal,
  params,
}: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ receiptId: string }>
}) {
  const { receiptId } = await params
  assertRouteUuid(receiptId)
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/receipts/${receiptId}`}
      title="Payment receipt"
      subtitle="Immutable snapshot captured when finance verified the settlement."
      render={async (actor) => {
        const receipt = await runPortalRead(() =>
          getReceiptForActor(createBillingRepo(), actor, receiptId),
        )
        return <ReceiptDetailView portal={portal} receipt={receipt} />
      }}
    />
  )
}

export function PortalReceiptDetailPage(props: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ receiptId: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalReceiptDetailInner {...props} />
    </Suspense>
  )
}

export function PortalSupportTicketsPage({ portal }: { readonly portal: "client" | "admin" }) {
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/support`}
      title="Support"
      subtitle="Shipment, billing, and documentation support conversations."
      render={async (actor) => {
        const [page, options] = await Promise.all([
          runPortalRead(() =>
            listSupportTicketsForActor(createSupportRepo(), actor, { limit: 50 }),
          ),
          resolveCompanyAndShipmentOptions(actor),
        ])
        const isStaff = actor.staffRole === "operations" || actor.staffRole === "finance"
        return (
          <SupportTicketsDirectoryView
            portal={portal}
            initialTickets={page.items}
            companies={options.companies}
            shipments={options.shipments}
            isStaff={isStaff}
          />
        )
      }}
    />
  )
}

async function PortalSupportTicketDetailInner({
  portal,
  params,
}: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ ticketId: string }>
}) {
  const { ticketId } = await params
  assertRouteUuid(ticketId)
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/support/${ticketId}`}
      title="Support ticket"
      subtitle="Track ticket status updates and coordinate directly with ShipSwift teams."
      render={async (actor) => {
        const ticket = await runPortalRead(() =>
          getSupportTicketForActor(createSupportRepo(), actor, ticketId),
        )
        const isStaff = actor.staffRole === "operations" || actor.staffRole === "finance"
        return <SupportTicketDetailView portal={portal} initialTicket={ticket} isStaff={isStaff} />
      }}
    />
  )
}

export function PortalSupportTicketDetailPage(props: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ ticketId: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalSupportTicketDetailInner {...props} />
    </Suspense>
  )
}

export function PortalClaimsPage({ portal }: { readonly portal: "client" | "admin" }) {
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/claims`}
      title="Claims"
      subtitle="Cargo loss-sharing claims, intake eligibility checks, and finance settlement approvals."
      render={async (actor) => {
        const repo = createBillingRepo()
        const policy = await runPortalRead(() => getActiveLossPolicyForActor(repo, actor))
        const canConfigurePolicy =
          portal === "admin" &&
          (actor.staffRole === "finance" || actor.staffRole === "config_admin")

        if (actor.staffRole === "config_admin") {
          return (
            <ClaimsDirectoryView
              portal={portal}
              initialClaims={[]}
              initialPolicy={policy}
              companies={[]}
              shipments={[]}
              canConfigurePolicy={canConfigurePolicy}
            />
          )
        }

        const [claimsPage, options] = await Promise.all([
          runPortalRead(() => listClaimsForActor(repo, actor, { limit: 50 })),
          resolveCompanyAndShipmentOptions(actor),
        ])

        return (
          <ClaimsDirectoryView
            portal={portal}
            initialClaims={claimsPage.items}
            initialPolicy={policy}
            companies={options.companies}
            shipments={options.shipments}
            canConfigurePolicy={canConfigurePolicy}
          />
        )
      }}
    />
  )
}

async function PortalClaimDetailInner({
  portal,
  params,
}: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ claimId: string }>
}) {
  const { claimId } = await params
  assertRouteUuid(claimId)
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/claims/${claimId}`}
      title="Claim detail"
      subtitle="Origin intake eligibility, policy calculation, and dual-finance approval log."
      render={async (actor) => {
        const claim = await runPortalRead(() =>
          getClaimForActor(createBillingRepo(), actor, claimId),
        )
        const isStaff = actor.staffRole === "operations" || actor.staffRole === "finance"
        const canManageFinance = portal === "admin" && actor.staffRole === "finance"
        return (
          <ClaimDetailView
            portal={portal}
            initialClaim={claim}
            currentUserId={actor.userId}
            isStaff={isStaff}
            canManageFinance={canManageFinance}
          />
        )
      }}
    />
  )
}

export function PortalClaimDetailPage(props: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ claimId: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalClaimDetailInner {...props} />
    </Suspense>
  )
}

async function PortalInvoiceDisputesInner({
  portal,
  searchParams,
}: {
  readonly portal: "client" | "admin"
  readonly searchParams: Promise<{ invoiceId?: string }>
}) {
  const { invoiceId } = await searchParams
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/invoice-disputes`}
      title="Invoice disputes"
      subtitle="Question billed charges and track finance dispute resolutions and credit notes."
      render={async (actor) => {
        const repo = createBillingRepo()
        const [disputesPage, invoicesPage] = await Promise.all([
          runPortalRead(() => listDisputesForActor(repo, actor, { limit: 50 })),
          runPortalRead(() => listInvoicesForActor(repo, actor, { limit: 100 })),
        ])
        return (
          <InvoiceDisputesDirectoryView
            portal={portal}
            initialDisputes={disputesPage.items}
            invoices={invoicesPage.items}
            defaultInvoiceId={invoiceId}
          />
        )
      }}
    />
  )
}

export function PortalInvoiceDisputesPage(props: {
  readonly portal: "client" | "admin"
  readonly searchParams: Promise<{ invoiceId?: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalInvoiceDisputesInner {...props} />
    </Suspense>
  )
}

async function PortalInvoiceDisputeDetailInner({
  portal,
  params,
}: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ disputeId: string }>
}) {
  const { disputeId } = await params
  assertRouteUuid(disputeId)
  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/invoice-disputes/${disputeId}`}
      title="Invoice dispute detail"
      subtitle="Review questioned charges and finance adjustment approvals."
      render={async (actor) => {
        const dispute = await runPortalRead(() =>
          getDisputeForActor(createBillingRepo(), actor, disputeId),
        )
        const canManageFinance = portal === "admin" && actor.staffRole === "finance"
        return (
          <InvoiceDisputeDetailView
            portal={portal}
            initialDispute={dispute}
            canManageFinance={canManageFinance}
          />
        )
      }}
    />
  )
}

export function PortalInvoiceDisputeDetailPage(props: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ disputeId: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalInvoiceDisputeDetailInner {...props} />
    </Suspense>
  )
}
