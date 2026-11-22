import { API_BASE_URL } from "./api"

export interface MobileAuthSessionPlaceholder {
  readonly status: "unauthenticated"
  readonly provider: "better-auth-pending-r1"
  readonly authBaseUrl: string
  readonly note: string
}

/**
 * R0 placeholder for Better Auth + @better-auth/expo client integration (scheduled for R1).
 */
export function getAuthSessionPlaceholder(): MobileAuthSessionPlaceholder {
  return {
    status: "unauthenticated",
    provider: "better-auth-pending-r1",
    authBaseUrl: `${API_BASE_URL}/api/auth`,
    note: "Better Auth Expo client and TOTP flows will be wired in R1.",
  }
}
