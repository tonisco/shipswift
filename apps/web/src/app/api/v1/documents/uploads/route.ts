import { NextResponse } from "next/server"

import { createDocumentUploadSchema } from "@/contracts/documents"
import { resolveServerActor } from "@/server/auth/session"
import { createDocumentsDeps } from "@/server/composition/documents"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import { initiateDocumentUploadForActor } from "@/server/modules/documents/application/use-cases"

export async function POST(request: Request): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "documents.initiate_upload" },
    async (requestId) => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, createDocumentUploadSchema)
      const idempotencyKey = request.headers.get("idempotency-key")?.trim() || null

      const result = await initiateDocumentUploadForActor(createDocumentsDeps(), actor, {
        ...body,
        idempotencyKey,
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
        { status: result.idempotentReplay ? 200 : 201 },
      )
    },
  )
}
