import { webApiFetch } from "./client-api"

export interface MeResponseData {
  readonly user: {
    readonly id: string
    readonly name: string
    readonly email: string
    readonly emailVerified: boolean
    readonly twoFactorEnabled: boolean
    readonly staffRole: "none" | "operations" | "finance" | "config_admin"
  }
  readonly assurance: {
    readonly requiredByPolicy: boolean
    readonly twoFactorVerifiedForSession: boolean
    readonly requiresTwoFactorEnrollment: boolean
    readonly requiresTwoFactorChallenge: boolean
  }
  readonly activeCompanyId: string | null
  readonly activeRole: "customer_admin" | "customer_member" | null
  readonly memberships: readonly {
    readonly membershipId: string
    readonly companyId: string
    readonly companyName: string
    readonly role: "customer_admin" | "customer_member"
    readonly status: "active" | "removed" | "left"
  }[]
  readonly preferences: {
    readonly activeCompanyId: string | null
    readonly shipmentUpdatesEmail: boolean
    readonly billingUpdatesEmail: boolean
    readonly marketingOptIn: boolean
    readonly timezone: string
  }
}

export function normalizeSafeNext(rawNext: string | null | undefined): string | null {
  if (!rawNext || !rawNext.startsWith("/") || rawNext.startsWith("//")) {
    return null
  }
  return rawNext
}

export async function resolvePostAuthDestination(nextParam?: string | null): Promise<string> {
  const safeNext = normalizeSafeNext(nextParam)
  try {
    const me = await webApiFetch<MeResponseData>("/me")
    if (me.assurance.requiresTwoFactorEnrollment) {
      return safeNext
        ? `/two-factor-setup?next=${encodeURIComponent(safeNext)}`
        : "/two-factor-setup"
    }
    if (me.assurance.requiresTwoFactorChallenge) {
      return safeNext
        ? `/two-factor-verify?next=${encodeURIComponent(safeNext)}`
        : "/two-factor-verify"
    }
    if (me.memberships.length === 0 && me.user.staffRole === "none") {
      return safeNext && safeNext !== "/onboarding"
        ? `/onboarding?next=${encodeURIComponent(safeNext)}`
        : "/onboarding"
    }
    if (safeNext) {
      return safeNext
    }
    if (me.user.staffRole !== "none") {
      return "/admin/customers"
    }
    return "/client/settings"
  } catch {
    return "/login"
  }
}
