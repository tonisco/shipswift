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
  STORAGE_PROVIDER: z.enum(["s3"]).default("s3"),
  PAYMENT_PROVIDER: z.enum(["none", "stripe", "paystack", "flutterwave"]).default("none"),
  BETTER_AUTH_SECRET: optionalNonEmptyString,
  BETTER_AUTH_URL: optionalUrl,
  TRUSTED_ORIGINS: z.string().default("http://localhost:3000,shipswift://"),
  RESEND_API_KEY: optionalNonEmptyString,
  EMAIL_FROM: z.string().email().default("no-reply@shipswift.example"),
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
    STORAGE_PROVIDER: process.env.STORAGE_PROVIDER,
    PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER,
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
    TRUSTED_ORIGINS: process.env.TRUSTED_ORIGINS,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    EMAIL_FROM: process.env.EMAIL_FROM,
    SENTRY_DSN: process.env.SENTRY_DSN,
  })

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ")
    throw new Error(`Invalid server environment configuration: ${details}`)
  }

  cachedEnv = parsed.data
  return cachedEnv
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
