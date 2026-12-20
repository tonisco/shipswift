import { z } from "zod"

import { getServerEnv } from "../config/env"
import type { PrivateObjectStore } from "../modules/documents/application/ports"
import { LocalPrivateObjectStore } from "../modules/documents/infrastructure/local-private-object-store"
import { S3PrivateObjectStore } from "../modules/documents/infrastructure/s3-private-object-store"

const storageAccountSchema = z.object({
  accountId: z.string().trim().min(1),
  bucket: z.string().trim().min(1).optional(),
  region: z.string().trim().min(1),
  endpoint: z.string().url().optional(),
  accessKeyId: z.string().trim().min(1),
  secretAccessKey: z.string().trim().min(1),
})

type StorageAccountConfig = z.infer<typeof storageAccountSchema>

function loadAdditionalStorageAccounts(): readonly StorageAccountConfig[] {
  const env = getServerEnv()
  if (!env.STORAGE_ACCOUNTS_JSON) {
    return []
  }
  const parsedJson = JSON.parse(env.STORAGE_ACCOUNTS_JSON) as unknown
  return z.array(storageAccountSchema).parse(parsedJson)
}

export function getLocalTransferSigningSecret(): string {
  const env = getServerEnv()
  if (env.BETTER_AUTH_SECRET) {
    return env.BETTER_AUTH_SECRET
  }
  if (env.NODE_ENV === "production") {
    throw new Error("BETTER_AUTH_SECRET is required in production to sign local object transfers.")
  }
  return "shipswift-local-storage-dev-secret"
}

export function createLocalObjectStore(bucketOverride?: string): LocalPrivateObjectStore {
  const env = getServerEnv()
  return new LocalPrivateObjectStore({
    rootDir: env.LOCAL_STORAGE_DIR,
    bucket: bucketOverride,
    appUrl: env.APP_URL,
    signingSecret: getLocalTransferSigningSecret(),
  })
}

export function createDefaultObjectStore(): PrivateObjectStore {
  const env = getServerEnv()
  if (env.STORAGE_PROVIDER === "s3") {
    if (!env.S3_BUCKET || !env.S3_REGION || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) {
      throw new Error(
        "STORAGE_PROVIDER is set to 's3' but required S3 configuration (S3_BUCKET, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY) is missing.",
      )
    }
    return new S3PrivateObjectStore({
      bucket: env.S3_BUCKET,
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      accountId: env.S3_ACCOUNT_ID,
    })
  }
  return createLocalObjectStore()
}

export function resolveObjectStore(location: {
  readonly storageProvider: string
  readonly storageAccountId?: string | null
  readonly bucket: string
}): PrivateObjectStore {
  if (location.storageProvider === "local") {
    return createLocalObjectStore(location.bucket)
  }

  if (location.storageProvider === "s3") {
    const env = getServerEnv()
    const requestedAccountId = location.storageAccountId?.trim() || null
    const activeAccountId = env.S3_ACCOUNT_ID?.trim() || "default"
    if (requestedAccountId && requestedAccountId !== activeAccountId) {
      const matched = loadAdditionalStorageAccounts().find(
        (acct) => acct.accountId === requestedAccountId,
      )
      if (matched) {
        return new S3PrivateObjectStore({
          bucket: location.bucket || matched.bucket || env.S3_BUCKET || "shipswift",
          region: matched.region,
          endpoint: matched.endpoint,
          accessKeyId: matched.accessKeyId,
          secretAccessKey: matched.secretAccessKey,
          accountId: matched.accountId,
        })
      }
      throw new Error(
        `Historical S3 storage account '${requestedAccountId}' is not configured in STORAGE_ACCOUNTS_JSON.`,
      )
    }

    if (!env.S3_REGION || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) {
      throw new Error("S3 credentials are required to access S3-stored document objects.")
    }
    return new S3PrivateObjectStore({
      bucket: location.bucket,
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      accountId: env.S3_ACCOUNT_ID,
    })
  }

  throw new Error(`Unsupported storage provider '${location.storageProvider}'.`)
}
