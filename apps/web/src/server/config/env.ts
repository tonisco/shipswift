import { z } from "zod"

const optionalNonEmptyString = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().min(1).optional(),
)

const optionalUrl = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().url().optional(),
)

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
  DATABASE_URL: optionalNonEmptyString,
  DIRECT_DATABASE_URL: optionalNonEmptyString,
  EMAIL_PROVIDER: z.enum(["resend", "console"]).default("resend"),
  REQUIRE_EMAIL_VERIFICATION: z.enum(["true", "false"]).default("false"),
  STORAGE_PROVIDER: z.enum(["s3", "local"]).default("s3"),
  S3_BUCKET: optionalNonEmptyString,
  S3_REGION: optionalNonEmptyString,
  S3_ENDPOINT: optionalUrl,
  S3_ACCESS_KEY_ID: optionalNonEmptyString,
  S3_SECRET_ACCESS_KEY: optionalNonEmptyString,
  S3_ACCOUNT_ID: optionalNonEmptyString,
  LOCAL_STORAGE_DIR: optionalNonEmptyString,
  FILE_SCANNER_MODE: z.enum(["local", "http", "unavailable"]).optional(),
  FILE_SCANNER_URL: optionalUrl,
  FILE_SCANNER_TOKEN: optionalNonEmptyString,
  PAYMENT_PROVIDER: z.enum(["none", "stripe", "paystack", "flutterwave"]).default("none"),
  BETTER_AUTH_SECRET: optionalNonEmptyString,
  BETTER_AUTH_URL: optionalUrl,
  TRUSTED_ORIGINS: z.string().default("http://localhost:3000,shipswift://"),
  GOOGLE_CLIENT_ID: optionalNonEmptyString,
  GOOGLE_CLIENT_SECRET: optionalNonEmptyString,
  APPLE_CLIENT_ID: optionalNonEmptyString,
  APPLE_CLIENT_SECRET: optionalNonEmptyString,
  APPLE_TEAM_ID: optionalNonEmptyString,
  APPLE_KEY_ID: optionalNonEmptyString,
  APPLE_PRIVATE_KEY: optionalNonEmptyString,
  APPLE_APP_BUNDLE_ID: z.string().trim().min(1).default("com.shipswift.app"),
  CARRIER_CONFIRMATION_SLA_MINUTES: z.coerce.number().int().positive().default(120),
  RESEND_API_KEY: optionalNonEmptyString,
  RESEND_WEBHOOK_SECRET: optionalNonEmptyString,
  EMAIL_FROM: z.string().email().default("no-reply@shipswift.example"),
  OPERATIONS_INBOX_EMAIL: z.string().email().default("operations@shipswift.example"),
  SENTRY_DSN: optionalUrl,
})

export type ServerEnv = z.infer<typeof envSchema>

let cachedEnv: ServerEnv | null = null

/**
 * Parses and caches validated server environment variables.
 */
export function getServerEnv(): ServerEnv {
  if (cachedEnv) {
    return cachedEnv
  }

  const parsed = envSchema.safeParse({
    NODE_ENV: process.env.NODE_ENV,
    APP_URL: process.env.APP_URL,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    DATABASE_URL: process.env.DATABASE_URL,
    DIRECT_DATABASE_URL: process.env.DIRECT_DATABASE_URL,
    EMAIL_PROVIDER: process.env.EMAIL_PROVIDER,
    REQUIRE_EMAIL_VERIFICATION: process.env.REQUIRE_EMAIL_VERIFICATION,
    STORAGE_PROVIDER: process.env.STORAGE_PROVIDER,
    S3_BUCKET: process.env.S3_BUCKET,
    S3_REGION: process.env.S3_REGION,
    S3_ENDPOINT: process.env.S3_ENDPOINT,
    S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
    S3_ACCOUNT_ID: process.env.S3_ACCOUNT_ID,
    LOCAL_STORAGE_DIR: process.env.LOCAL_STORAGE_DIR,
    FILE_SCANNER_MODE: process.env.FILE_SCANNER_MODE,
    FILE_SCANNER_URL: process.env.FILE_SCANNER_URL,
    FILE_SCANNER_TOKEN: process.env.FILE_SCANNER_TOKEN,
    PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER,
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
    TRUSTED_ORIGINS: process.env.TRUSTED_ORIGINS,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    APPLE_CLIENT_ID: process.env.APPLE_CLIENT_ID,
    APPLE_CLIENT_SECRET: process.env.APPLE_CLIENT_SECRET,
    APPLE_TEAM_ID: process.env.APPLE_TEAM_ID,
    APPLE_KEY_ID: process.env.APPLE_KEY_ID,
    APPLE_PRIVATE_KEY: process.env.APPLE_PRIVATE_KEY,
    APPLE_APP_BUNDLE_ID: process.env.APPLE_APP_BUNDLE_ID,
    CARRIER_CONFIRMATION_SLA_MINUTES: process.env.CARRIER_CONFIRMATION_SLA_MINUTES,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    RESEND_WEBHOOK_SECRET: process.env.RESEND_WEBHOOK_SECRET,
    EMAIL_FROM: process.env.EMAIL_FROM,
    OPERATIONS_INBOX_EMAIL: process.env.OPERATIONS_INBOX_EMAIL,
    SENTRY_DSN: process.env.SENTRY_DSN,
  })

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ")
    throw new Error(`Invalid server environment configuration: ${details}`)
  }

  cachedEnv = {
    ...parsed.data,
    FILE_SCANNER_MODE:
      parsed.data.FILE_SCANNER_MODE ??
      (parsed.data.NODE_ENV === "production" ? "unavailable" : "local"),
  }
  return cachedEnv
}

export function resetServerEnvCache(): void {
  cachedEnv = null
}

/**
 * Returns DATABASE_URL or throws a clear error when database access is requested.
 */
export function requireDatabaseUrl(): string {
  const { DATABASE_URL } = getServerEnv()
  if (!DATABASE_URL) {
    throw new Error("DATABASE_URL is required for database operations.")
  }
  return DATABASE_URL
}
