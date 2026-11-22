import Constants from "expo-constants"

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

function resolveApiBaseUrl(): string {
  const extra = Constants.expoConfig?.extra as { apiUrl?: unknown } | undefined
  const configured =
    process.env.EXPO_PUBLIC_API_URL ??
    (typeof extra?.apiUrl === "string" ? extra.apiUrl : undefined) ??
    "http://localhost:3000"
  return configured.replace(/\/+$/, "")
}

export const API_BASE_URL = resolveApiBaseUrl()

/**
 * Typed fetch wrapper for ShipSwift /api/v1 endpoints with session cookie forwarding.
 */
export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`
  const url = `${API_BASE_URL}/api/v1${normalizedPath}`

  const headers = new Headers(init.headers)
  headers.set("Accept", "application/json")
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json")
  }

  const response = await fetch(url, {
    ...init,
    headers,
    credentials: "include",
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
      // Fall back to default normalized error when response body is not JSON.
    }

    throw new ApiClientError(response.status, errorPayload)
  }

  return (await response.json()) as T
}

export function getApiHealth(): Promise<HealthResponse> {
  return apiRequest<HealthResponse>("/health", { method: "GET" })
}
