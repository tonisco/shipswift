import { NextResponse } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import { createAdminRepo, getReportExportObjectStore } from "@/server/composition/admin"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { assertReportExportDownloadableForStaff } from "@/server/modules/admin/application/use-cases"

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
    const store = getReportExportObjectStore()
    const bytes = await store.readObjectBytes({
      bucket: store.bucket,
      objectKey: downloadable.storageKey,
    })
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
