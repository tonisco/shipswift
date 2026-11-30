import { NextResponse } from "next/server"

import { updatePreferencesSchema } from "@/contracts/identity"
import { resolveServerActor } from "@/server/auth/session"
import { createIdentityRepo } from "@/server/composition/identity"
import { parseJsonBody, withApiHandler } from "@/server/http/api"
import { updateMePreferences } from "@/server/modules/identity/application/use-cases"

export async function PATCH(request: Request): Promise<NextResponse> {
  return withApiHandler(
    request,
    { mutation: true, operation: "me.preferences.update" },
    async () => {
      const actor = await resolveServerActor(request.headers)
      const body = await parseJsonBody(request, updatePreferencesSchema)
      const updated = await updateMePreferences(createIdentityRepo(), actor, body)
      return NextResponse.json({ data: updated }, { status: 200 })
    },
  )
}
