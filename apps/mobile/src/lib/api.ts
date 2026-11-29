import * as Network from "expo-network"

import { AUTH_BASE_URL, authClient } from "./auth-client"

export interface ApiErrorPayload {
  readonly code: string
  readonly message: string
  readonly fieldErrors?: Record<string, string[]>
  readonly requestId: string
}

export class ApiClientError extends Error {
  readonly status: number
  readonly code: string
  readonly requestId: string
  readonly fieldErrors?: Record<string, string[]>

  constructor(status: number, payload: ApiErrorPayload) {
    super(payload.message)
    this.name = "ApiClientError"
    this.status = status
    this.code = payload.code
    this.requestId = payload.requestId
    this.fieldErrors = payload.fieldErrors
  }
}

export interface HealthResponse {
  readonly data: {
    readonly status: "ok"
    readonly timestamp: string
  }
}

export interface MobileMeResponse {
  readonly data: {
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
      readonly status: string
    }[]
  }
}

export const API_BASE_URL = AUTH_BASE_URL

export async function isNetworkOnline(): Promise<boolean> {
  try {
    const state = await Network.getNetworkStateAsync()
    return Boolean(state.isConnected && state.isInternetReachable !== false)
  } catch {
    return true
  }
}

/**
 * Typed fetch wrapper for ShipSwift /api/v1 endpoints forwarding Better Auth session cookies
 * exclusively to the configured ShipSwift host.
 */
export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`
  const url = `${API_BASE_URL}/api/v1${normalizedPath}`

  const headers = new Headers(init.headers)
  headers.set("Accept", "application/json")
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json")
  }

  // Only forward stored session cookies to the configured ShipSwift backend origin.
  if (url.startsWith(`${API_BASE_URL}/`)) {
    const cookie = await authClient.getCookie()
    if (cookie) {
      headers.set("Cookie", cookie)
    }
  }

  const response = await fetch(url, {
    ...init,
    headers,
    credentials: "omit",
  })

  if (!response.ok) {
    let errorPayload: ApiErrorPayload = {
      code: "request_failed",
      message: `Request failed with status ${response.status}`,
      requestId: "unknown",
    }

    try {
      const json = (await response.json()) as { error?: Partial<ApiErrorPayload> }
      if (json.error && typeof json.error.message === "string") {
        errorPayload = {
          code: typeof json.error.code === "string" ? json.error.code : "request_failed",
          message: json.error.message,
          fieldErrors: json.error.fieldErrors,
          requestId: typeof json.error.requestId === "string" ? json.error.requestId : "unknown",
        }
      }
    } catch {
      // Preserve default payload for non-JSON error responses.
    }

    throw new ApiClientError(response.status, errorPayload)
  }

  return (await response.json()) as T
}

export function getApiHealth(): Promise<HealthResponse> {
  return apiRequest<HealthResponse>("/health")
}

export function getMobileMe(): Promise<MobileMeResponse> {
  return apiRequest<MobileMeResponse>("/me")
}

export function createMobileCompany(input: {
  readonly name: string
  readonly country: string
  readonly defaultService: "Ocean freight" | "Air freight" | "Road freight"
  readonly defaultLane?: string
}): Promise<{ readonly data: { readonly id: string; readonly name: string } }> {
  return apiRequest("/companies", {
    method: "POST",
    body: JSON.stringify(input),
  })
}

export function switchMobileActiveCompany(companyId: string): Promise<unknown> {
  return apiRequest("/me/active-company", {
    method: "POST",
    body: JSON.stringify({ companyId }),
  })
}

export function acceptMobileInvitation(token: string): Promise<unknown> {
  return apiRequest("/invitations/accept", {
    method: "POST",
    body: JSON.stringify({ token }),
  })
}

export function declineMobileInvitation(token: string): Promise<unknown> {
  return apiRequest("/invitations/decline", {
    method: "POST",
    body: JSON.stringify({ token }),
  })
}

export interface MobileCompanyMember {
  readonly id: string
  readonly userId: string
  readonly companyId: string
  readonly name: string
  readonly email: string
  readonly role: "customer_admin" | "customer_member"
  readonly status: string
  readonly twoFactorEnabled: boolean
}

export function getMobileCompanyMembers(
  companyId: string,
): Promise<{ readonly data: readonly MobileCompanyMember[] }> {
  return apiRequest(`/companies/${companyId}/members`)
}

export function transferMobileCompanyAdmin(
  companyId: string,
  input: {
    readonly toMemberId: string
    readonly currentPassword?: string
    readonly totpCode?: string
  },
): Promise<{ readonly data: readonly MobileCompanyMember[] }> {
  return apiRequest(`/companies/${companyId}/transfer-admin`, {
    method: "POST",
    body: JSON.stringify(input),
  })
}

export function leaveMobileCompany(companyId: string): Promise<unknown> {
  return apiRequest(`/companies/${companyId}/leave`, {
    method: "POST",
  })
}

export function requestMobileAccountDeletion(input: {
  readonly confirmEmail: string
  readonly reason?: string
  readonly currentPassword?: string
  readonly totpCode?: string
}): Promise<unknown> {
  return apiRequest("/me/deletion-requests", {
    method: "POST",
    body: JSON.stringify({
      source: "mobile_settings",
      confirmEmail: input.confirmEmail,
      reason: input.reason || null,
      ...(input.currentPassword ? { currentPassword: input.currentPassword } : {}),
      ...(input.totpCode ? { totpCode: input.totpCode } : {}),
    }),
  })
}
