import { NextResponse } from "next/server"

import { reviewDocumentSchema } from "@/contracts/documents"
import { resolveServerActor } from "@/server/auth/session"
import { createDocumentsRepo } from "@/server/composition/documents"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { reviewDocumentForStaff } from "@/server/modules/documents/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ documentId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "documents.review" },
    async (requestId) => {
      const { documentId } = await context.params
      assertValidUuid(documentId, "documentId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, reviewDocumentSchema)

      const doc = await reviewDocumentForStaff(createDocumentsRepo(), actor, {
        documentId,
        reviewStatus: body.reviewStatus,
        reviewNote: body.reviewNote ?? null,
        requestId,
      })

      return NextResponse.json({ data: doc }, { status: 200 })
    },
  )
}
