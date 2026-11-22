export interface Greeting {
  readonly message: string
  readonly issuedAt: string
}

/**
 * Pure domain rule for constructing a sanitized ShipSwift greeting.
 */
export function createGreeting(name: string | undefined, issuedAt: string): Greeting {
  const normalized = name?.trim()
  const target = normalized && normalized.length > 0 ? normalized : "ShipSwift"
  return {
    message: `Hello, ${target}!`,
    issuedAt,
  }
}
