import { createHash } from "node:crypto"

import { getPrismaClient } from "../../../infrastructure/prisma"
import type { PrivateObjectStore } from "../../documents/application/ports"
import { buildFinanceReportCsv, buildOperationsReportCsv } from "../domain/admin"
import { PrismaAdminRepository } from "./prisma-admin-repository"

export async function processReportExportOutboxEventPg(
  objectStore: PrivateObjectStore,
  payload: Record<string, unknown>,
): Promise<void> {
  if (typeof payload.exportId !== "string") throw new Error("Missing report export ID.")
  const db = getPrismaClient()
  const record = await db.reportExport.findUnique({ where: { id: payload.exportId } })
  if (!record || record.status === "completed" || record.status === "expired") return
  const where = { id: record.id }
  const scope = record.scopedCompanyIds
  const allowed = await db.staffAssignment.count({
    where: {
      userId: record.requestedById,
      companyId: { in: scope },
      user: {
        deletedAt: null,
        staffRole: record.reportType === "operations" ? "operations" : "finance",
      },
    },
  })
  if (
    record.expiresAt <= new Date() ||
    !scope.length ||
    allowed !== scope.length ||
    (record.companyId && !scope.includes(record.companyId))
  ) {
    await db.reportExport.update({ where, data: { status: "expired" } })
    return
  }
  await db.reportExport.update({ where, data: { status: "processing", errorMessage: null } })
  try {
    const filters = record.filters as Record<string, string | null>
    const input = {
      scopedCompanyIds: scope,
      companyId: record.companyId ?? undefined,
      service: filters.service ?? undefined,
      fromDate: filters.from ? new Date(filters.from) : null,
      toDate: filters.to ? new Date(filters.to) : null,
      fromRaw: filters.fromRaw ?? null,
      toRaw: filters.toRaw ?? null,
    }
    const repo = new PrismaAdminRepository()
    let csvText: string, rowCount: number
    if (record.reportType === "operations") {
      const report = await repo.buildOperationsReport(input)
      csvText = buildOperationsReportCsv(report)
      rowCount = report.shipmentRows.length
    } else {
      const report = await repo.buildFinanceReport(input)
      csvText = buildFinanceReportCsv(report)
      rowCount = report.shipmentMarginRows.length
    }
    const bytes = Buffer.from(csvText, "utf8")
    const sha256 = createHash("sha256").update(bytes).digest("hex")
    const fileName = record.reference.toLowerCase() + "-" + record.reportType + "-report.csv"
    const storageKey = "report-exports/" + record.id + "/" + sha256 + "/" + fileName
    if (
      !(await objectStore.inspectObject({ bucket: objectStore.bucket, objectKey: storageKey }))
        .exists
    ) {
      await objectStore.writeObjectBytes({
        bucket: objectStore.bucket,
        objectKey: storageKey,
        bytes,
        mimeType: "text/csv",
      })
    }
    await db.reportExport.updateMany({
      where: { ...where, status: "processing" },
      data: {
        status: "completed",
        storageProvider: objectStore.storageProvider,
        storageAccountId: objectStore.storageAccountId,
        bucket: objectStore.bucket,
        storageKey,
        fileName,
        contentType: "text/csv",
        byteSize: bytes.byteLength,
        sha256,
        rowCount,
        completedAt: new Date(),
      },
    })
  } catch (error) {
    await db.reportExport.updateMany({
      where: { ...where, status: "processing" },
      data: { status: "failed", errorMessage: "Report generation failed." },
    })
    throw error
  }
}
