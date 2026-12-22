import { requireDatabaseUrl } from "../config/env"
import { closePgPool } from "../infrastructure/db"
import { logError, logWarn } from "../infrastructure/logger"
import { PgBossQueueAdapter } from "../infrastructure/pg-boss-queue"
import { PgOutboxStore } from "../infrastructure/pg-outbox-store"
import { disconnectPrismaClient } from "../infrastructure/prisma"
import { dispatchPendingOutboxEvents, registerOutboxWorker } from "../jobs/outbox"
import type { OutboxStore } from "../jobs/ports"
import { ADMIN_EVENT_TYPES } from "../modules/admin/domain/admin"
import { processCarrierWebhook } from "../modules/admin/infrastructure/carrier-webhook-worker"
import { processReportExportOutboxEventPg } from "../modules/admin/infrastructure/pg-report-export-worker"
import { reconcilePendingPaymentsSweep } from "../modules/billing/application/use-cases"
import { PrismaBillingRepository } from "../modules/billing/infrastructure/prisma-billing-repository"
import {
  isBillingAndDocumentOutboxEventType,
  processBillingAndDocumentOutboxEvent,
  processFulfilmentNotificationOutboxEvent,
  processInquiryOutboxEmail,
  processQuoteNotificationOutboxEvent,
} from "../modules/communications/application/use-cases"
import { COMMUNICATIONS_EVENT_TYPES } from "../modules/communications/domain/email"
import { rescanQuarantinedDocuments } from "../modules/documents/application/use-cases"
import { FULFILMENT_EVENT_TYPES } from "../modules/fulfilment/domain/fulfilment"
import { detectOverdueCarrierConfirmationsPg } from "../modules/fulfilment/infrastructure/pg-overdue-sweep"
import { QUOTES_EVENT_TYPES } from "../modules/quotes/domain/quote"
import { createCommunicationsDeps } from "./communications"
import { createDocumentsDeps } from "./documents"
import { createPaymentGatewayForProvider } from "./payment-gateways"
import { createDefaultObjectStore } from "./storage"

export interface WorkerRuntime {
  start(): Promise<void>
  dispatchPending(): Promise<number>
  reconcilePayments(): Promise<{ checked: number; updated: number }>
  rescanQuarantinedDocuments(): Promise<{
    scanned: number
    resolved: number
    infected: number
  }>
  sweepOverdueConfirmations(options?: {
    readonly olderThanMinutes?: number
    readonly now?: Date
  }): Promise<number>
  waitUntilDrained(timeoutMs?: number): Promise<void>
  stop(): Promise<void>
  logWarn: typeof logWarn
  logError: typeof logError
}

export interface WorkerRuntimeDependencies {
  readonly outboxStore?: OutboxStore
}

/**
 * Worker composition root wiring concrete queue/outbox adapters into job orchestration.
 */
export function createWorkerRuntime(deps: WorkerRuntimeDependencies = {}): WorkerRuntime {
  const connectionString = requireDatabaseUrl()
  const queue = new PgBossQueueAdapter(connectionString)
  const outboxStore = deps.outboxStore ?? new PgOutboxStore()
  const failures: Array<{ readonly eventId?: string; readonly errorMessage: string }> = []

  queue.onError((error: Error) => {
    logError("Queue adapter error", {
      operation: "worker.queue",
      error: error.message,
    })
  })

  return {
    async start(): Promise<void> {
      await queue.start()
      await registerOutboxWorker(
        queue,
        outboxStore,
        {
          warn: logWarn,
          error: logError,
        },
        {
          onJobFailed(eventId, errorMessage) {
            failures.push({ eventId, errorMessage })
          },
          async onProcessEvent(event) {
            if (event.eventType === COMMUNICATIONS_EVENT_TYPES.SEND_INQUIRY_NOTIFICATION) {
              const payload = event.payload as {
                readonly inquiryId?: string
                readonly internalMessageId?: string
              }
              if (payload?.inquiryId && payload?.internalMessageId) {
                await processInquiryOutboxEmail(createCommunicationsDeps(), {
                  inquiryId: payload.inquiryId,
                  internalMessageId: payload.internalMessageId,
                })
              }
            } else if (
              event.eventType === QUOTES_EVENT_TYPES.NOTIFY_QUOTE_SUBMITTED ||
              event.eventType === QUOTES_EVENT_TYPES.NOTIFY_QUOTE_ISSUED ||
              event.eventType === QUOTES_EVENT_TYPES.NOTIFY_QUOTE_ACCEPTED
            ) {
              await processQuoteNotificationOutboxEvent(createCommunicationsDeps(), {
                eventId: event.eventId,
                eventType: event.eventType,
                payload: (event.payload as Record<string, unknown>) ?? {},
              })
            } else if (
              Object.values(FULFILMENT_EVENT_TYPES).includes(
                event.eventType as (typeof FULFILMENT_EVENT_TYPES)[keyof typeof FULFILMENT_EVENT_TYPES],
              )
            ) {
              await processFulfilmentNotificationOutboxEvent(createCommunicationsDeps(), {
                eventId: event.eventId,
                eventType: event.eventType,
                payload: (event.payload as Record<string, unknown>) ?? {},
              })
            } else if (isBillingAndDocumentOutboxEventType(event.eventType)) {
              await processBillingAndDocumentOutboxEvent(createCommunicationsDeps(), {
                eventId: event.eventId,
                eventType: event.eventType,
                payload: (event.payload as Record<string, unknown>) ?? {},
              })
            } else if (event.eventType === ADMIN_EVENT_TYPES.PROCESS_CARRIER_WEBHOOK) {
              await processCarrierWebhook(event.payload)
            } else if (event.eventType === ADMIN_EVENT_TYPES.GENERATE_REPORT_EXPORT) {
              await processReportExportOutboxEventPg(
                createDefaultObjectStore(),
                (event.payload as Record<string, unknown>) ?? {},
              )
            }
          },
        },
      )
    },
    async dispatchPending(): Promise<number> {
      return dispatchPendingOutboxEvents(outboxStore, queue)
    },
    reconcilePayments() {
      return reconcilePendingPaymentsSweep(
        new PrismaBillingRepository(),
        createPaymentGatewayForProvider,
      )
    },
    rescanQuarantinedDocuments() {
      return rescanQuarantinedDocuments(createDocumentsDeps())
    },
    async sweepOverdueConfirmations(
      options: { readonly olderThanMinutes?: number; readonly now?: Date } = {},
    ): Promise<number> {
      return detectOverdueCarrierConfirmationsPg(options)
    },
    async waitUntilDrained(timeoutMs = 10_000): Promise<void> {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        if (failures.length > 0) {
          const summary = failures
            .map((failure) => `${failure.eventId ?? "unknown"}: ${failure.errorMessage}`)
            .join("; ")
          throw new Error(`One or more outbox jobs failed during run: ${summary}`)
        }

        const remaining = await outboxStore.countActive()
        if (remaining === 0) {
          const failedCount = await outboxStore.countFailed()
          if (failures.length > 0 || failedCount > 0) {
            throw new Error(
              `Outbox drain detected ${Math.max(failures.length, failedCount)} failed event(s).`,
            )
          }
          return
        }
        await dispatchPendingOutboxEvents(outboxStore, queue)
        await new Promise((resolve) => setTimeout(resolve, 100))
      }

      if (failures.length > 0) {
        const summary = failures
          .map((failure) => `${failure.eventId ?? "unknown"}: ${failure.errorMessage}`)
          .join("; ")
        throw new Error(`One or more outbox jobs failed during run: ${summary}`)
      }

      const remaining = await outboxStore.countActive()
      if (remaining > 0) {
        throw new Error(`Timed out waiting for ${remaining} outbox event(s) to finish processing.`)
      }
      const failedCount = await outboxStore.countFailed()
      if (failedCount > 0) {
        throw new Error(`Outbox drain detected ${failedCount} failed event(s).`)
      }
    },
    async stop(): Promise<void> {
      await queue.stop()
      await disconnectPrismaClient()
      await closePgPool()
    },
    logWarn,
    logError,
  }
}
