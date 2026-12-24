import { notFound, redirect } from "next/navigation"
import { Suspense } from "react"

import { createBillingRepo, isSandboxGatewayPermittedInEnv } from "@/server/composition/billing"
import { getServerEnv } from "@/server/config/env"
import {
  getInvoiceForActor,
  getPaymentAttemptForActor,
  getRefundForActor,
  listPaymentAttemptsForInvoiceForActor,
  listRefundsForActor,
  listRefundSourcesForActor,
} from "@/server/modules/billing/application/use-cases"
import { AuthorizationError, NotFoundError } from "@/server/modules/identity/domain/errors"

import {
  InvoicePayView,
  PaymentFailedView,
  PaymentPendingView,
  RefundDetailView,
  RefundsDirectoryView,
} from "./payments-refunds-views"
import { PortalPageFrame } from "./portal-page-frame"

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

async function PortalInvoicePayInner({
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
      nextPath={`/${portal}/invoices/${invoiceId}/pay`}
      title="Pay invoice online"
      subtitle="Hosted provider checkout with webhook-verified settlement and idempotency protection."
      render={async (actor) => {
        const billingRepo = createBillingRepo()
        const [invoice, existingAttempts] = await Promise.all([
          runPortalRead(() => getInvoiceForActor(billingRepo, actor, invoiceId)),
          runPortalRead(() => listPaymentAttemptsForInvoiceForActor(billingRepo, actor, invoiceId)),
        ])
        const env = getServerEnv()
        const providerEnabled =
          env.PAYMENT_PROVIDER === "sandbox"
            ? isSandboxGatewayPermittedInEnv(env)
            : env.PAYMENT_PROVIDER !== "none"

        return (
          <InvoicePayView
            portal={portal}
            invoice={invoice}
            existingAttempts={existingAttempts}
            paymentProviderEnabled={providerEnabled}
            providerLabel={env.PAYMENT_PROVIDER}
          />
        )
      }}
    />
  )
}

export function PortalInvoicePayPage(props: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ invoiceId: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalInvoicePayInner {...props} />
    </Suspense>
  )
}

async function PortalPaymentPendingInner({
  portal,
  params,
}: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ paymentId: string }>
}) {
  const { paymentId } = await params
  assertRouteUuid(paymentId)

  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/payments/${paymentId}/pending`}
      title="Payment status"
      subtitle="Authoritative payment status confirmed only through verified provider webhooks or reconciliation."
      render={async (actor) => {
        const attempt = await runPortalRead(() =>
          getPaymentAttemptForActor(createBillingRepo(), actor, paymentId),
        )
        const canReconcile = portal === "admin" && actor.staffRole === "finance"
        return (
          <PaymentPendingView
            portal={portal}
            initialAttempt={attempt}
            canReconcile={canReconcile}
          />
        )
      }}
    />
  )
}

export function PortalPaymentPendingPage(props: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ paymentId: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalPaymentPendingInner {...props} />
    </Suspense>
  )
}

async function PortalPaymentFailedInner({
  portal,
  params,
}: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ paymentId: string }>
}) {
  const { paymentId } = await params
  assertRouteUuid(paymentId)

  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/payments/${paymentId}/failed`}
      title="Payment attempt did not complete"
      subtitle="Review the provider response, retry checkout, or ask finance to reconcile."
      render={async (actor) => {
        const attempt = await runPortalRead(() =>
          getPaymentAttemptForActor(createBillingRepo(), actor, paymentId),
        )
        const canReconcile = portal === "admin" && actor.staffRole === "finance"
        return (
          <PaymentFailedView portal={portal} initialAttempt={attempt} canReconcile={canReconcile} />
        )
      }}
    />
  )
}

export function PortalPaymentFailedPage(props: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ paymentId: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalPaymentFailedInner {...props} />
    </Suspense>
  )
}

async function PortalRefundsInner({
  portal,
  searchParams,
}: {
  readonly portal: "client" | "admin"
  readonly searchParams: Promise<{ invoiceId?: string; invoice?: string }>
}) {
  const { invoiceId, invoice } = await searchParams
  const rawInvoiceId = invoiceId?.trim() || invoice?.trim() || undefined
  const preselectedInvoiceId =
    rawInvoiceId && UUID_REGEX.test(rawInvoiceId) ? rawInvoiceId : undefined

  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/refunds`}
      title="Refunds"
      subtitle="Customer refund requests, cumulative balance protection, and dual-finance approval."
      render={async (actor) => {
        const billingRepo = createBillingRepo()
        const canCreateRefund = portal === "client" && actor.staffRole === "none"
        const [refundsPage, invoicesForRefund] = await Promise.all([
          runPortalRead(() => listRefundsForActor(billingRepo, actor, { limit: 50 })),
          canCreateRefund
            ? runPortalRead(() =>
                listRefundSourcesForActor(billingRepo, actor, preselectedInvoiceId),
              )
            : Promise.resolve([]),
        ])

        return (
          <RefundsDirectoryView
            portal={portal}
            initialRefunds={refundsPage.items}
            initialNextCursor={refundsPage.nextCursor}
            canCreateRefund={canCreateRefund}
            invoicesForRefund={invoicesForRefund}
            initialInvoiceId={preselectedInvoiceId}
          />
        )
      }}
    />
  )
}

export function PortalRefundsPage(props: {
  readonly portal: "client" | "admin"
  readonly searchParams: Promise<{ invoiceId?: string; invoice?: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalRefundsInner {...props} />
    </Suspense>
  )
}

async function PortalRefundDetailInner({
  portal,
  params,
}: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ refundId: string }>
}) {
  const { refundId } = await params
  assertRouteUuid(refundId)

  return (
    <PortalPageFrame
      portal={portal}
      nextPath={`/${portal}/refunds/${refundId}`}
      title="Refund detail"
      subtitle="Segregated finance preparation and approval with provider disbursement tracking."
      render={async (actor) => {
        const refund = await runPortalRead(() =>
          getRefundForActor(createBillingRepo(), actor, refundId),
        )
        const canManageFinance = portal === "admin" && actor.staffRole === "finance"
        return (
          <RefundDetailView
            portal={portal}
            initialRefund={refund}
            canManageFinance={canManageFinance}
            currentActorId={actor.userId}
          />
        )
      }}
    />
  )
}

export function PortalRefundDetailPage(props: {
  readonly portal: "client" | "admin"
  readonly params: Promise<{ refundId: string }>
}) {
  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PortalRefundDetailInner {...props} />
    </Suspense>
  )
}
