import { headers as nextHeaders } from "next/headers"
import { redirect } from "next/navigation"
import { connection } from "next/server"

import { resolveServerActor } from "@/server/auth/session"
import {
  type ActorSessionContext,
  getTwoFactorGateState,
  isStaffRole,
} from "@/server/modules/identity/domain/access"

function hasSessionCookie(headerStore: Headers): boolean {
  const cookieHeader = headerStore.get("cookie") ?? ""
  return (
    cookieHeader.includes("better-auth.session_token=") ||
    cookieHeader.includes("__Secure-better-auth.session_token=")
  )
}

export async function requirePortalActor(options: {
  readonly portal: "client" | "admin"
  readonly nextPath: string
}): Promise<ActorSessionContext> {
  await connection()
  const headerStore = await nextHeaders()
  const actor = await resolveServerActor(headerStore)
  if (!actor) {
    const encodedNext = encodeURIComponent(options.nextPath)
    if (hasSessionCookie(headerStore)) {
      redirect(`/session-expired?next=${encodedNext}`)
    }
    redirect(`/login?next=${encodedNext}`)
  }

  const gate = getTwoFactorGateState(actor)
  if (gate.requiresEnrollment) {
    redirect(`/two-factor-setup?next=${encodeURIComponent(options.nextPath)}`)
  }
  if (gate.requiresChallenge) {
    redirect(`/two-factor-verify?next=${encodeURIComponent(options.nextPath)}`)
  }

  if (options.portal === "admin" && !isStaffRole(actor.staffRole)) {
    redirect("/access-denied")
  }

  if (options.portal === "client" && !actor.activeCompanyId && actor.memberships.length === 0) {
    if (isStaffRole(actor.staffRole)) {
      redirect("/admin/dashboard")
    }
    redirect("/onboarding")
  }

  return actor
}
