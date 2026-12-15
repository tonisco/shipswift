import { createHash } from "node:crypto"

import { getServerEnv } from "../config/env"
import type { DocumentsRepository } from "../modules/documents/application/ports"
import type { DocumentsServiceDeps } from "../modules/documents/application/use-cases"
import {
  HttpFileScanner,
  LocalFileScanner,
  UnavailableFileScanner,
} from "../modules/documents/infrastructure/local-file-scanner"
import { verifyLocalTransferToken } from "../modules/documents/infrastructure/local-private-object-store"
import { PrismaDocumentsRepository } from "../modules/documents/infrastructure/prisma-documents-repository"
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../modules/identity/domain/errors"
import {
  createDefaultObjectStore,
  createLocalObjectStore,
  getLocalTransferSigningSecret,
  resolveObjectStore,
} from "./storage"

export {
  createDefaultObjectStore,
  createLocalObjectStore,
  getLocalTransferSigningSecret,
  resolveObjectStore,
}

export function createDocumentsRepo(): DocumentsRepository {
  return new PrismaDocumentsRepository()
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
