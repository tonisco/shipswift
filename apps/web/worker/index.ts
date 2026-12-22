import path from "node:path"

import dotenv from "dotenv"

import { createWorkerRuntime } from "../src/server/composition/worker"
import { createErrorReporter } from "../src/server/infrastructure/error-reporter"

const errorReporter = createErrorReporter()

dotenv.config({ path: path.resolve(process.cwd(), ".env"), quiet: true })
dotenv.config({ path: path.resolve(process.cwd(), "../../.env"), quiet: true })

async function startWorker(): Promise<void> {
  const runOnce = process.argv.includes("--once")
  const runtime = createWorkerRuntime()

  await runtime.start()
  const openedExceptions = await runtime.sweepOverdueConfirmations()
  const reconciliation = await runtime.reconcilePayments()
  const rescanSummary = await runtime.rescanQuarantinedDocuments()
  const dispatched = await runtime.dispatchPending()
  runtime.logWarn("ShipSwift background worker started", {
    runOnce,
    openedExceptions,
    reconciliation,
    rescanSummary,
    dispatched,
  })

  if (runOnce) {
    try {
      await runtime.waitUntilDrained()
      runtime.logWarn("ShipSwift one-shot worker drained outbox", { dispatched, openedExceptions })
    } finally {
      await runtime.stop()
    }
    return
  }

  let inFlight: Promise<void> | undefined
  const reconciliationTimer = setInterval(() => {
    if (inFlight) return
    inFlight = runtime
      .reconcilePayments()
      .then(() => {})
      .catch((error: unknown) => {
        errorReporter.captureException({
          message: "Payment reconciliation failed",
          operation: "worker.reconcile_payments",
          error,
        })
      })
      .finally(() => {
        inFlight = undefined
      })
  }, 30000)

  let dispatchInFlight: Promise<void> | undefined
  const timer = setInterval(() => {
    if (dispatchInFlight) return
    dispatchInFlight = (async () => {
      try {
        await runtime.sweepOverdueConfirmations()
      } catch (error: unknown) {
        errorReporter.captureException({
          message: "Overdue confirmation sweep failed",
          operation: "worker.sweep_overdue_confirmations",
          error,
        })
      }
      try {
        await runtime.rescanQuarantinedDocuments()
      } catch (error: unknown) {
        errorReporter.captureException({
          message: "Quarantined document rescan sweep failed",
          operation: "worker.rescan_quarantined_documents",
          error,
        })
      }
      try {
        await runtime.dispatchPending()
      } catch (error: unknown) {
        errorReporter.captureException({
          message: "Outbox dispatch cycle failed",
          operation: "worker.dispatch",
          error,
        })
      }
    })().finally(() => {
      dispatchInFlight = undefined
    })
  }, 5000)

  const shutdown = async (signal: string) => {
    clearInterval(timer)
    clearInterval(reconciliationTimer)
    await Promise.allSettled([inFlight, dispatchInFlight])
    runtime.logWarn("Stopping ShipSwift background worker", { signal })
    await runtime.stop()
    process.exit(0)
  }

  process.on("SIGINT", () => {
    void shutdown("SIGINT")
  })
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM")
  })
}

startWorker().catch((error: unknown) => {
  errorReporter.captureException({
    message: "Worker failed to start",
    operation: "worker.start",
    error,
  })
  process.exit(1)
})
