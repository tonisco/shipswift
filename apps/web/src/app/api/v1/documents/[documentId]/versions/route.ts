import { NextResponse } from "next/server"

import { createDocumentVersionSchema } from "@/contracts/documents"
import { resolveServerActor } from "@/server/auth/session"
import { createDocumentsDeps } from "@/server/composition/documents"
import { assertValidUuid, parseJsonBody, withApiHandler } from "@/server/http/api"
import { initiateDocumentVersionUploadForActor } from "@/server/modules/documents/application/use-cases"

export async function POST(
  request: Request,
  context: { params: Promise<{ documentId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "documents.initiate_version_upload" },
    async (requestId) => {
      const { documentId } = await context.params
      assertValidUuid(documentId, "documentId")
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createDocumentVersionSchema)

      const result = await initiateDocumentVersionUploadForActor(createDocumentsDeps(), actor, {
        documentId,
        fileName: body.fileName,
        mimeType: body.mimeType,
        sizeBytes: body.sizeBytes,
        requestId,
      })

      return NextResponse.json(
        {
          data: {
            document: result.document,
            upload: result.upload,
            versionId: result.versionId,
          },
        },
        { status: 201 },
      )
    },
  )
}
