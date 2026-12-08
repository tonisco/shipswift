import { createHash } from "node:crypto"

import { getServerEnv } from "../config/env"
import type {
  DocumentsRepository,
  PrivateObjectStore,
} from "../modules/documents/application/ports"
import type { DocumentsServiceDeps } from "../modules/documents/application/use-cases"
import {
  HttpFileScanner,
  LocalFileScanner,
  UnavailableFileScanner,
} from "../modules/documents/infrastructure/local-file-scanner"
import {
  LocalPrivateObjectStore,
  verifyLocalTransferToken,
} from "../modules/documents/infrastructure/local-private-object-store"
import { PrismaDocumentsRepository } from "../modules/documents/infrastructure/prisma-documents-repository"
import { S3PrivateObjectStore } from "../modules/documents/infrastructure/s3-private-object-store"
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../modules/identity/domain/errors"

export function getLocalTransferSigningSecret(): string {
  const env = getServerEnv()
  return env.BETTER_AUTH_SECRET ?? "shipswift-local-storage-dev-secret"
}

export function createDocumentsRepo(): DocumentsRepository {
  return new PrismaDocumentsRepository()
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

export function createFileScannerFromEnv() {
  const env = getServerEnv()
  if (env.FILE_SCANNER_MODE === "unavailable") {
    return new UnavailableFileScanner()
  }
  if (env.FILE_SCANNER_MODE === "http") {
    if (!env.FILE_SCANNER_URL) {
      return new UnavailableFileScanner()
    }
    return new HttpFileScanner({
      endpointUrl: env.FILE_SCANNER_URL,
      bearerToken: env.FILE_SCANNER_TOKEN,
    })
  }
  return new LocalFileScanner()
}

export function createDocumentsDeps(): DocumentsServiceDeps {
  return {
    repo: createDocumentsRepo(),
    defaultObjectStore: createDefaultObjectStore(),
    resolveObjectStore,
    scanner: createFileScannerFromEnv(),
  }
}

export async function writeLocalTransferObject(input: {
  readonly token: string
  readonly bytes: Uint8Array
}): Promise<{ readonly bucket: string; readonly objectKey: string; readonly sizeBytes: number }> {
  const payload = verifyLocalTransferToken(input.token, getLocalTransferSigningSecret())
  if (!payload || payload.op !== "upload") {
    throw new AuthorizationError("Upload token is invalid or expired.")
  }
  if (typeof payload.maxBytes === "number" && input.bytes.byteLength > payload.maxBytes) {
    throw new ValidationError("Uploaded file exceeds the authorized byte size.")
  }
  if (input.bytes.byteLength === 0) {
    throw new ValidationError("Uploaded file cannot be empty.")
  }

  const store = createLocalObjectStore(payload.bucket)
  const existing = await store.inspectObject({
    bucket: payload.bucket,
    objectKey: payload.objectKey,
  })
  if (existing.exists) {
    throw new ConflictError(
      "Private object already exists and cannot be overwritten.",
      "object_already_exists",
    )
  }

  await store.writeObjectBytes({
    bucket: payload.bucket,
    objectKey: payload.objectKey,
    bytes: input.bytes,
  })
  return {
    bucket: payload.bucket,
    objectKey: payload.objectKey,
    sizeBytes: input.bytes.byteLength,
  }
}

export async function readLocalTransferObject(token: string): Promise<{
  readonly bytes: Uint8Array
  readonly mimeType: string
  readonly fileName: string
}> {
  const payload = verifyLocalTransferToken(token, getLocalTransferSigningSecret())
  if (!payload || payload.op !== "download") {
    throw new AuthorizationError("Download link is invalid or expired.")
  }

  const store = createLocalObjectStore(payload.bucket)
  const inspected = await store.inspectObject({
    bucket: payload.bucket,
    objectKey: payload.objectKey,
  })
  if (!inspected.exists) {
    throw new NotFoundError("Stored document version not found.")
  }

  const bytes = await store.readObjectBytes({
    bucket: payload.bucket,
    objectKey: payload.objectKey,
  })
  if (payload.expectedChecksumSha256) {
    const actualChecksum = createHash("sha256").update(bytes).digest("hex")
    if (actualChecksum !== payload.expectedChecksumSha256) {
      throw new ConflictError(
        "Stored document bytes failed SHA-256 integrity verification.",
        "document_integrity_mismatch",
      )
    }
  }
  return {
    bytes,
    mimeType: payload.mimeType,
    fileName: payload.fileName ?? "document",
  }
}
