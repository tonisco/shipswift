import { NextResponse } from "next/server"

import { completeDocumentUploadSchema } from "@/contracts/documents"
import { resolveServerActor } from "@/server/auth/session"
import { createDocumentsDeps } from "@/server/composition/documents"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { completeDocumentUploadForActor } from "@/server/modules/documents/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ documentId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "documents.complete_upload" },
    async (requestId) => {
      const { documentId } = await context.params
      assertValidUuid(documentId, "documentId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, completeDocumentUploadSchema)

      const doc = await completeDocumentUploadForActor(createDocumentsDeps(), actor, {
        documentId,
        versionId: body.versionId,
        checksumSha256: body.checksumSha256,
        requestId,
      })

      return NextResponse.json({ data: doc }, { status: 200 })
    },
  )
}
