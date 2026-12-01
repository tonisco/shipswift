export interface WebApiErrorPayload {
  readonly code: string
  readonly message: string
  readonly fieldErrors?: Record<string, string[]>
  readonly requestId: string
}

export class WebApiError extends Error {
  readonly status: number
  readonly code: string
  readonly fieldErrors?: Record<string, string[]>
  readonly requestId: string

  constructor(status: number, payload: WebApiErrorPayload) {
    super(payload.message)
    this.name = "WebApiError"
    this.status = status
    this.code = payload.code
    this.fieldErrors = payload.fieldErrors
    this.requestId = payload.requestId
  }
}

export async function webApiFetchPaged<T>(
  path: string,
  init: RequestInit = {},
): Promise<{ readonly data: T; readonly page: { readonly nextCursor: string | null } }> {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`
  const headers = new Headers(init.headers)
  headers.set("Accept", "application/json")
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json")
  }

  const response = await fetch(`/api/v1${normalizedPath}`, {
    ...init,
    headers,
    credentials: "include",
  })

  if (!response.ok) {
    let payload: WebApiErrorPayload = {
      code: "request_failed",
      message: `Request failed with status ${response.status}.`,
      requestId: "unknown",
    }
    try {
      const json = (await response.json()) as { error?: Partial<WebApiErrorPayload> }
      if (json.error?.message) {
        payload = {
          code: json.error.code ?? "request_failed",
          message: json.error.message,
          fieldErrors: json.error.fieldErrors,
          requestId: json.error.requestId ?? "unknown",
        }
      }
    } catch {
      // Preserve fallback error payload on non-JSON failure response.
    }
    throw new WebApiError(response.status, payload)
  }

  return (await response.json()) as {
    readonly data: T
    readonly page: { readonly nextCursor: string | null }
  }
}

export async function webApiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`
  const headers = new Headers(init.headers)
  headers.set("Accept", "application/json")
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json")
  }

  const response = await fetch(`/api/v1${normalizedPath}`, {
    ...init,
    headers,
    credentials: "include",
  })

  if (!response.ok) {
    let payload: WebApiErrorPayload = {
      code: "request_failed",
      message: `Request failed with status ${response.status}.`,
      requestId: "unknown",
    }
    try {
      const json = (await response.json()) as { error?: Partial<WebApiErrorPayload> }
      if (json.error?.message) {
        payload = {
          code: json.error.code ?? "request_failed",
          message: json.error.message,
          fieldErrors: json.error.fieldErrors,
          requestId: json.error.requestId ?? "unknown",
        }
      }
    } catch {
      // Preserve fallback error payload on non-JSON failure response.
    }
    throw new WebApiError(response.status, payload)
  }

  const json = (await response.json()) as { data: T }
  return json.data
}
