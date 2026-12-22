import { createHash } from "node:crypto"

import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import {
  createAdminRepo,
  getReportExportObjectStore,
  resolveObjectStore,
} from "@/server/composition/admin"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { assertReportExportDownloadableForStaff } from "@/server/modules/admin/application/use-cases"
import { ConflictError } from "@/server/modules/identity/domain/errors"

export async function GET(
  request: Request,
  context: { params: Promise<{ exportId: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "reports.exports.download" }, async () => {
    const { exportId } = await context.params
    assertValidUuid(exportId, "exportId")
    const actor = await resolveServerActor(request.headers)
    const downloadable = await assertReportExportDownloadableForStaff(
      createAdminRepo(),
      actor,
      exportId,
    )
    const store =
      downloadable.storageProvider && downloadable.bucket
        ? resolveObjectStore({
            storageProvider: downloadable.storageProvider,
            storageAccountId: downloadable.storageAccountId,
            bucket: downloadable.bucket,
          })
        : getReportExportObjectStore()
    const bucket = downloadable.bucket ?? store.bucket
    const bytes = await store.readObjectBytes({
      bucket,
      objectKey: downloadable.storageKey,
    })
    if (downloadable.sha256) {
      const actualSha256 = createHash("sha256").update(bytes).digest("hex")
      if (actualSha256 !== downloadable.sha256.trim().toLowerCase()) {
        throw new ConflictError(
          "Report export file failed SHA-256 integrity verification.",
          "export_integrity_mismatch",
        )
      }
    }
    const safeFileName = (
      downloadable.view.fileName ?? `${downloadable.view.reference.toLowerCase()}.csv`
    ).replace(/[^a-zA-Z0-9._-]+/g, "-")

    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${safeFileName}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    })
  })
}
