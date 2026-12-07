export function assertSafeApiBaseUrl(rawUrl: string, isDev: boolean): string {
  const normalized = rawUrl.trim().replace(/\/+$/, "")
  const parsed = new URL(normalized)
  if (!isDev && parsed.protocol !== "https:") {
    throw new Error("ShipSwift mobile production API URL must use HTTPS.")
  }
  return normalized
}
