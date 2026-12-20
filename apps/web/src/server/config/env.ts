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
  STORAGE_ACCOUNTS_JSON: optionalNonEmptyString,
  LOCAL_STORAGE_DIR: optionalNonEmptyString,
  FILE_SCANNER_MODE: z.enum(["local", "http", "unavailable"]).optional(),
  FILE_SCANNER_URL: optionalUrl,
  FILE_SCANNER_TOKEN: optionalNonEmptyString,
  PAYMENT_PROVIDER: z
    .enum(["none", "stripe", "paystack", "flutterwave", "sandbox"])
    .default("none"),
  STRIPE_ACCOUNT_ID: optionalNonEmptyString,
  PAYSTACK_ACCOUNT_ID: optionalNonEmptyString,
  FLUTTERWAVE_ACCOUNT_ID: optionalNonEmptyString,
  PAYMENT_ACCOUNTS_JSON: optionalNonEmptyString,
  STRIPE_SECRET_KEY: optionalNonEmptyString,
  STRIPE_WEBHOOK_SECRET: optionalNonEmptyString,
  PAYSTACK_SECRET_KEY: optionalNonEmptyString,
  FLUTTERWAVE_SECRET_KEY: optionalNonEmptyString,
  FLUTTERWAVE_WEBHOOK_HASH: optionalNonEmptyString,
  SANDBOX_PAYMENT_WEBHOOK_SECRET: optionalNonEmptyString,
  SANDBOX_PAYMENT_DIR: optionalNonEmptyString,
  ALLOW_LOCAL_SANDBOX_E2E: z.enum(["true", "false"]).default("false"),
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
  CARRIER_WEBHOOK_CARRIER_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().uuid().toLowerCase().optional(),
  ),
  CARRIER_WEBHOOK_SECRET: optionalNonEmptyString,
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
export function parseServerEnv(rawEnv: Record<string, string | undefined>): ServerEnv {
  const parsed = envSchema.safeParse({
    NODE_ENV: rawEnv.NODE_ENV,
    APP_URL: rawEnv.APP_URL,
    NEXT_PUBLIC_APP_URL: rawEnv.NEXT_PUBLIC_APP_URL,
    DATABASE_URL: rawEnv.DATABASE_URL,
    DIRECT_DATABASE_URL: rawEnv.DIRECT_DATABASE_URL,
    EMAIL_PROVIDER: rawEnv.EMAIL_PROVIDER,
    REQUIRE_EMAIL_VERIFICATION: rawEnv.REQUIRE_EMAIL_VERIFICATION,
    STORAGE_PROVIDER: rawEnv.STORAGE_PROVIDER,
    S3_BUCKET: rawEnv.S3_BUCKET,
    S3_REGION: rawEnv.S3_REGION,
    S3_ENDPOINT: rawEnv.S3_ENDPOINT,
    S3_ACCESS_KEY_ID: rawEnv.S3_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY: rawEnv.S3_SECRET_ACCESS_KEY,
    S3_ACCOUNT_ID: rawEnv.S3_ACCOUNT_ID,
    STORAGE_ACCOUNTS_JSON: rawEnv.STORAGE_ACCOUNTS_JSON,
    LOCAL_STORAGE_DIR: rawEnv.LOCAL_STORAGE_DIR,
    FILE_SCANNER_MODE: rawEnv.FILE_SCANNER_MODE,
    FILE_SCANNER_URL: rawEnv.FILE_SCANNER_URL,
    FILE_SCANNER_TOKEN: rawEnv.FILE_SCANNER_TOKEN,
    PAYMENT_PROVIDER: rawEnv.PAYMENT_PROVIDER,
    STRIPE_ACCOUNT_ID: rawEnv.STRIPE_ACCOUNT_ID,
    PAYSTACK_ACCOUNT_ID: rawEnv.PAYSTACK_ACCOUNT_ID,
    FLUTTERWAVE_ACCOUNT_ID: rawEnv.FLUTTERWAVE_ACCOUNT_ID,
    PAYMENT_ACCOUNTS_JSON: rawEnv.PAYMENT_ACCOUNTS_JSON,
    STRIPE_SECRET_KEY: rawEnv.STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET: rawEnv.STRIPE_WEBHOOK_SECRET,
    PAYSTACK_SECRET_KEY: rawEnv.PAYSTACK_SECRET_KEY,
    FLUTTERWAVE_SECRET_KEY: rawEnv.FLUTTERWAVE_SECRET_KEY,
    FLUTTERWAVE_WEBHOOK_HASH: rawEnv.FLUTTERWAVE_WEBHOOK_HASH,
    SANDBOX_PAYMENT_WEBHOOK_SECRET: rawEnv.SANDBOX_PAYMENT_WEBHOOK_SECRET,
    SANDBOX_PAYMENT_DIR: rawEnv.SANDBOX_PAYMENT_DIR,
    ALLOW_LOCAL_SANDBOX_E2E: rawEnv.ALLOW_LOCAL_SANDBOX_E2E,
    BETTER_AUTH_SECRET: rawEnv.BETTER_AUTH_SECRET,
    BETTER_AUTH_URL: rawEnv.BETTER_AUTH_URL,
    TRUSTED_ORIGINS: rawEnv.TRUSTED_ORIGINS,
    GOOGLE_CLIENT_ID: rawEnv.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: rawEnv.GOOGLE_CLIENT_SECRET,
    APPLE_CLIENT_ID: rawEnv.APPLE_CLIENT_ID,
    APPLE_CLIENT_SECRET: rawEnv.APPLE_CLIENT_SECRET,
    APPLE_TEAM_ID: rawEnv.APPLE_TEAM_ID,
    APPLE_KEY_ID: rawEnv.APPLE_KEY_ID,
    APPLE_PRIVATE_KEY: rawEnv.APPLE_PRIVATE_KEY,
    APPLE_APP_BUNDLE_ID: rawEnv.APPLE_APP_BUNDLE_ID,
    CARRIER_CONFIRMATION_SLA_MINUTES: rawEnv.CARRIER_CONFIRMATION_SLA_MINUTES,
    CARRIER_WEBHOOK_CARRIER_ID: rawEnv.CARRIER_WEBHOOK_CARRIER_ID,
    CARRIER_WEBHOOK_SECRET: rawEnv.CARRIER_WEBHOOK_SECRET,
    RESEND_API_KEY: rawEnv.RESEND_API_KEY,
    RESEND_WEBHOOK_SECRET: rawEnv.RESEND_WEBHOOK_SECRET,
    EMAIL_FROM: rawEnv.EMAIL_FROM,
    OPERATIONS_INBOX_EMAIL: rawEnv.OPERATIONS_INBOX_EMAIL,
    SENTRY_DSN: rawEnv.SENTRY_DSN,
  })

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ")
    throw new Error(`Invalid server environment configuration: ${details}`)
  }

  if (parsed.data.NODE_ENV === "production" && parsed.data.PAYMENT_PROVIDER === "sandbox") {
    const appHost = new URL(parsed.data.APP_URL).hostname
    const isLocalTestHarness =
      (appHost === "localhost" || appHost === "127.0.0.1") &&
      parsed.data.ALLOW_LOCAL_SANDBOX_E2E === "true"
    if (!isLocalTestHarness) {
      throw new Error("PAYMENT_PROVIDER=sandbox is forbidden when NODE_ENV=production.")
    }
  }

  return {
    ...parsed.data,
    FILE_SCANNER_MODE:
      parsed.data.FILE_SCANNER_MODE ??
      (parsed.data.NODE_ENV === "production" ? "unavailable" : "local"),
  }
}

export function getServerEnv(): ServerEnv {
  if (cachedEnv) {
    return cachedEnv
  }

  cachedEnv = parseServerEnv(process.env)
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
