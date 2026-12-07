import * as Network from "expo-network"

import { AUTH_BASE_URL, authClient } from "./auth-client"
import { enqueueOfflineWrite, flushPendingWrites, listPendingWrites } from "./offline-queue"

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
export async function apiRequest<T>(
  path: string,
  init: RequestInit & { readonly skipAuthCookie?: boolean } = {},
): Promise<T> {
  const { skipAuthCookie, ...fetchInit } = init
  const normalizedPath = path.startsWith("/") ? path : `/${path}`
  const url = `${API_BASE_URL}/api/v1${normalizedPath}`

  const headers = new Headers(fetchInit.headers)
  headers.set("Accept", "application/json")
  if (fetchInit.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json")
  }

  // Only forward stored session cookies to the configured ShipSwift backend origin.
  if (!skipAuthCookie && url.startsWith(`${API_BASE_URL}/`)) {
    const cookie = await authClient.getCookie()
    if (cookie) {
      headers.set("Cookie", cookie)
    }
  }

  const response = await fetch(url, {
    ...fetchInit,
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

export function closeMobileCompany(
  companyId: string,
  input: {
    readonly confirmCompanyName: string
    readonly reason?: string
    readonly currentPassword?: string
    readonly totpCode?: string
  },
): Promise<unknown> {
  return apiRequest(`/companies/${companyId}/close`, {
    method: "POST",
    body: JSON.stringify({
      confirmCompanyName: input.confirmCompanyName,
      ...(input.reason ? { reason: input.reason } : {}),
      ...(input.currentPassword ? { currentPassword: input.currentPassword } : {}),
      ...(input.totpCode ? { totpCode: input.totpCode } : {}),
    }),
  })
}

export async function flushPendingMobileWrites() {
  const online = await isNetworkOnline()
  if (!online) {
    const pending = await listPendingWrites()
    return { processed: 0, succeeded: 0, dropped: 0, remaining: pending.length }
  }
  return flushPendingWrites(async (item) => {
    const normalizedPath = item.path.startsWith("/") ? item.path : `/${item.path}`
    const url = `${API_BASE_URL}/api/v1${normalizedPath}`
    const headers = new Headers({
      Accept: "application/json",
      "Content-Type": "application/json",
      "Idempotency-Key": item.idempotencyKey,
      "X-Request-Id": item.requestId,
    })
    const cookie = await authClient.getCookie()
    if (cookie) {
      headers.set("Cookie", cookie)
    }
    const response = await fetch(url, {
      method: item.method,
      headers,
      body: item.body,
      credentials: "omit",
    })
    return { status: response.status }
  })
}

export async function submitIdempotentMobileWrite<T>(input: {
  readonly method: "POST" | "PATCH"
  readonly path: string
  readonly payload: unknown
  readonly idempotencyKey?: string
}): Promise<{ readonly queued: boolean; readonly data: T | null }> {
  const body = JSON.stringify(input.payload)
  const idempotencyKey =
    input.idempotencyKey?.trim() ||
    `mob_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
  if (!(await isNetworkOnline())) {
    await enqueueOfflineWrite({
      method: input.method,
      path: input.path,
      body,
      idempotencyKey,
    })
    return { queued: true, data: null }
  }
  try {
    const data = await apiRequest<T>(input.path, {
      method: input.method,
      headers: { "Idempotency-Key": idempotencyKey },
      body,
    })
    return { queued: false, data }
  } catch (error) {
    if (!(error instanceof ApiClientError)) {
      await enqueueOfflineWrite({
        method: input.method,
        path: input.path,
        body,
        idempotencyKey,
      })
      return { queued: true, data: null }
    }
    throw error
  }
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

export interface MobileQuoteChargeLine {
  readonly id: string
  readonly label: string
  readonly category: string
  readonly amountMinor: number
}

export interface MobileQuoteVersion {
  readonly id: string
  readonly versionNumber: number
  readonly status: string
  readonly currency: string
  readonly totalAmountMinor: number
  readonly customerNote: string | null
  readonly validUntil: string
  readonly chargeLines: readonly MobileQuoteChargeLine[]
}

export interface MobileQuote {
  readonly id: string
  readonly reference: string
  readonly companyId: string | null
  readonly companyName: string | null
  readonly origin: string
  readonly destination: string
  readonly service: string
  readonly preferredDate: string | null
  readonly status: string
  readonly cargoItems: readonly {
    readonly id: string
    readonly goodsDescription: string
    readonly packageCount: number
    readonly grossWeightKg: number
    readonly weightUnit: string
    readonly lengthCm?: number | null
    readonly widthCm?: number | null
    readonly heightCm?: number | null
    readonly dimensionUnit?: string | null
  }[]
  readonly routeLegs?: readonly {
    readonly id: string
    readonly sequence: number
    readonly origin: string
    readonly destination: string
    readonly service: string
    readonly notes: string | null
  }[]
  readonly versions: readonly MobileQuoteVersion[]
  readonly booking: {
    readonly id: string
    readonly reference: string
    readonly status: string
    readonly currency: string
    readonly agreedSellingMinor: number
  } | null
}

export function getMobileQuotes(
  input: {
    readonly companyId?: string | null
    readonly cursor?: string | null
    readonly limit?: number
  } = {},
): Promise<{
  readonly data: readonly MobileQuote[]
  readonly page: { readonly nextCursor: string | null }
}> {
  const query = new URLSearchParams()
  if (input.companyId) {
    query.set("companyId", input.companyId)
  }
  if (input.limit) {
    query.set("limit", String(input.limit))
  }
  if (input.cursor) {
    query.set("cursor", input.cursor)
  }
  const suffix = query.toString()
  return apiRequest(suffix ? `/quotes?${suffix}` : "/quotes")
}

export function getMobileQuoteDetail(quoteId: string): Promise<{ readonly data: MobileQuote }> {
  return apiRequest(`/quotes/${quoteId}`)
}

export interface MobilePublicMilestone {
  readonly status: string
  readonly title: string
  readonly location: string | null
  readonly occurredAt: string
}

export interface MobilePublicTracking {
  readonly reference: string
  readonly status: string
  readonly service: string
  readonly origin: string
  readonly destination: string
  readonly estimatedArrivalAt: string | null
  readonly lastMilestoneAt: string | null
  readonly milestones: readonly MobilePublicMilestone[]
}

export interface MobileShipmentEvent {
  readonly id: string
  readonly status: string
  readonly title: string
  readonly location: string | null
  readonly notes: string | null
  readonly occurredAt: string
  readonly recordedAt: string
}

export interface MobileShipment {
  readonly id: string
  readonly reference: string
  readonly bookingId: string
  readonly bookingReference: string
  readonly companyId: string
  readonly companyName: string | null
  readonly carrierName: string | null
  readonly carrierReference: string | null
  readonly status: string
  readonly service: string
  readonly origin: string
  readonly destination: string
  readonly estimatedArrivalAt: string | null
  readonly nextMilestone: string | null
  readonly lastMilestoneAt: string | null
  readonly deliveredAt: string | null
  readonly viewerPartyRoles: readonly string[]
  readonly events: readonly MobileShipmentEvent[]
  readonly pickups: readonly {
    readonly id: string
    readonly reference: string
    readonly scheduledDate: string
    readonly windowLabel: string
    readonly timezone: string
    readonly status: string
  }[]
  readonly delivery: {
    readonly receivedByName: string
    readonly deliveredAt: string
    readonly timezone: string
    readonly outcome: string
    readonly condition: string
    readonly expectedPackages: number
    readonly observedPackages: number
  } | null
}

export function lookupMobilePublicTracking(
  reference: string,
): Promise<{ readonly data: MobilePublicTracking }> {
  return apiRequest("/public/tracking/lookup", {
    method: "POST",
    skipAuthCookie: true,
    body: JSON.stringify({ reference }),
  })
}

export function getMobileShipments(
  input: {
    readonly cursor?: string | null
    readonly limit?: number
  } = {},
): Promise<{
  readonly data: readonly MobileShipment[]
  readonly page: { readonly nextCursor: string | null }
}> {
  const query = new URLSearchParams()
  if (input.limit) {
    query.set("limit", String(input.limit))
  }
  if (input.cursor) {
    query.set("cursor", input.cursor)
  }
  const suffix = query.toString()
  return apiRequest(suffix ? `/shipments?${suffix}` : "/shipments")
}

export function getMobileShipmentDetail(
  shipmentId: string,
): Promise<{ readonly data: MobileShipment }> {
  return apiRequest(`/shipments/${shipmentId}`)
}
