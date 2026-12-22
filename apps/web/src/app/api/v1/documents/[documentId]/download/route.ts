import { NextResponse } from "next/server"

import { downloadDocumentSchema } from "@/contracts/documents"
import { resolveServerActor } from "@/server/auth/session"
import { createDocumentsDeps } from "@/server/composition/documents"
import { assertValidUuid, withApiHandler } from "@/server/http/api"
import { issueDocumentDownloadForActor } from "@/server/modules/documents/application/use-cases"
import { ValidationError } from "@/server/modules/identity/domain/errors"

export async function POST(
  request: Request,
  context: { params: Promise<{ documentId: string }> },
): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "documents.download" },
    async (requestId) => {
      const { documentId } = await context.params
      assertValidUuid(documentId, "documentId")
      const actor = await resolveServerActor(request.headers)

      let versionNumber: number | undefined
      const text = await request.text()
      if (text.trim().length > 0) {
        let json: unknown
        try {
          json = JSON.parse(text)
        } catch {
          throw new ValidationError("Request body must be valid JSON.")
        }
        const parsed = downloadDocumentSchema.safeParse(json)
        if (!parsed.success) {
          throw new ValidationError("Invalid download parameters.")
        }
        versionNumber = parsed.data.versionNumber
      }

      const result = await issueDocumentDownloadForActor(createDocumentsDeps(), actor, {
        documentId,
        versionNumber,
        requestId,
      })

      return NextResponse.json({ data: result }, { status: 200 })
    },
  )
}
