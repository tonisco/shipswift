import { redirect } from "next/navigation"

import { resolveServerActor } from "@/server/auth/session"
import {
  type ActorSessionContext,
  getTwoFactorGateState,
  isStaffRole,
} from "@/server/modules/identity/domain/access"

export async function requirePortalActor(options: {
  readonly portal: "client" | "admin"
  readonly nextPath: string
}): Promise<ActorSessionContext> {
  const actor = await resolveServerActor()
  if (!actor) {
    redirect(`/login?next=${encodeURIComponent(options.nextPath)}`)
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
