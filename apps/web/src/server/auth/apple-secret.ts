import { createSign } from "node:crypto"

export interface AppleClientSecretInput {
  readonly clientId: string
  readonly teamId: string
  readonly keyId: string
  readonly privateKey: string
  readonly nowSeconds?: number
  readonly ttlSeconds?: number
}

function encodeBase64Url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url")
}

function normalizePrivateKeyPem(raw: string): string {
  const unescaped = raw.replace(/\\n/g, "\n").trim()
  if (unescaped.includes("BEGIN PRIVATE KEY") || unescaped.includes("BEGIN EC PRIVATE KEY")) {
    return unescaped
  }
  const compact = unescaped.replace(/\s+/g, "")
  const lines = compact.match(/.{1,64}/g)?.join("\n") ?? compact
  return `-----BEGIN PRIVATE KEY-----\n${lines}\n-----END PRIVATE KEY-----`
}

/**
 * Generates an Apple Sign In ES256 client-secret JWT signed with the team's P-256 private key.
 */
export function generateAppleClientSecret(input: AppleClientSecretInput): {
  readonly token: string
  readonly expiresAtSeconds: number
} {
  const iat = input.nowSeconds ?? Math.floor(Date.now() / 1000)
  const ttl = Math.min(Math.max(input.ttlSeconds ?? 3600, 300), 15_777_000)
  const exp = iat + ttl

  const header = encodeBase64Url(
    JSON.stringify({
      alg: "ES256",
      kid: input.keyId,
      typ: "JWT",
    }),
  )
  const payload = encodeBase64Url(
    JSON.stringify({
      iss: input.teamId,
      iat,
      exp,
      aud: "https://appleid.apple.com",
      sub: input.clientId,
    }),
  )

  const signingInput = `${header}.${payload}`
  const signer = createSign("SHA256")
  signer.update(signingInput, "utf8")
  signer.end()

  const signature = signer.sign({
    key: normalizePrivateKeyPem(input.privateKey),
    dsaEncoding: "ieee-p1363",
  })

  return {
    token: `${signingInput}.${encodeBase64Url(signature)}`,
    expiresAtSeconds: exp,
  }
}

const REFRESH_BUFFER_SECONDS = 10 * 60

interface CachedAppleSecret {
  readonly cacheKey: string
  readonly token: string
  readonly expiresAtSeconds: number
}

let cachedAppleSecret: CachedAppleSecret | null = null

export function getOrRefreshAppleClientSecret(input: {
  readonly clientId?: string
  readonly teamId?: string
  readonly keyId?: string
  readonly privateKey?: string
  readonly staticClientSecret?: string
  readonly nowSeconds?: number
}): {
  readonly token: string
  readonly expiresAtSeconds: number | null
  readonly renewed: boolean
} | null {
  if (input.clientId && input.teamId && input.keyId && input.privateKey) {
    const nowSeconds = input.nowSeconds ?? Math.floor(Date.now() / 1000)
    const cacheKey = `${input.clientId}:${input.teamId}:${input.keyId}:${input.privateKey.slice(0, 24)}`
    if (
      cachedAppleSecret &&
      cachedAppleSecret.cacheKey === cacheKey &&
      cachedAppleSecret.expiresAtSeconds - REFRESH_BUFFER_SECONDS > nowSeconds
    ) {
      return {
        token: cachedAppleSecret.token,
        expiresAtSeconds: cachedAppleSecret.expiresAtSeconds,
        renewed: false,
      }
    }

    const generated = generateAppleClientSecret({
      clientId: input.clientId,
      teamId: input.teamId,
      keyId: input.keyId,
      privateKey: input.privateKey,
      nowSeconds,
    })
    cachedAppleSecret = {
      cacheKey,
      token: generated.token,
      expiresAtSeconds: generated.expiresAtSeconds,
    }
    return {
      token: generated.token,
      expiresAtSeconds: generated.expiresAtSeconds,
      renewed: true,
    }
  }

  if (input.clientId && input.staticClientSecret) {
    return {
      token: input.staticClientSecret,
      expiresAtSeconds: null,
      renewed: false,
    }
  }

  return null
}

export function resetAppleClientSecretCache(): void {
  cachedAppleSecret = null
}
