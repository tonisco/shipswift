import { NextResponse } from "next/server"

import { readLocalTransferObject, writeLocalTransferObject } from "@/server/composition/documents"
import { withApiHandler } from "@/server/http/api"

export async function PUT(
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "documents.transfer_upload" }, async () => {
    const { token } = await context.params
    const bytes = new Uint8Array(await request.arrayBuffer())
    const result = await writeLocalTransferObject({ token, bytes })
    return NextResponse.json({ data: result }, { status: 200 })
  })
}

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  return withApiHandler(request, { operation: "documents.transfer_download" }, async () => {
    const { token } = await context.params
    const object = await readLocalTransferObject(token)
    const safeFileName = object.fileName.replace(/["\\\r\n]+/g, "-")
    return new NextResponse(Buffer.from(object.bytes), {
      status: 200,
      headers: {
        "Content-Type": object.mimeType,
        "Content-Disposition": `attachment; filename="${safeFileName}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    })
  })
}
