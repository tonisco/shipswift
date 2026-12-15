import { getServerEnv } from "../config/env"
import type { PrivateObjectStore } from "../modules/documents/application/ports"
import { LocalPrivateObjectStore } from "../modules/documents/infrastructure/local-private-object-store"
import { S3PrivateObjectStore } from "../modules/documents/infrastructure/s3-private-object-store"

export function getLocalTransferSigningSecret(): string {
  const env = getServerEnv()
  return env.BETTER_AUTH_SECRET ?? "shipswift-local-storage-dev-secret"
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
  readonly bucket: string
}): PrivateObjectStore {
  if (location.storageProvider === "local") {
    return createLocalObjectStore(location.bucket)
  }

  if (location.storageProvider === "s3") {
    const env = getServerEnv()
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

  return createDefaultObjectStore()
}
