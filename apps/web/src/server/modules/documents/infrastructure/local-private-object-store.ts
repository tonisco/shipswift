import { createHmac, timingSafeEqual } from "node:crypto"
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"

import { ConflictError } from "../../identity/domain/errors"
import type {
  PrivateDownloadAccess,
  PrivateObjectStore,
  PrivateUploadAuthorization,
  StoredObjectInspection,
} from "../application/ports"
import { sanitizeFileName } from "../domain/document"

export interface LocalTransferTokenPayload {
  readonly op: "upload" | "download"
  readonly bucket: string
  readonly objectKey: string
  readonly mimeType: string
  readonly fileName?: string
  readonly maxBytes?: number
  readonly expectedChecksumSha256?: string
  readonly exp: number
}

function resolveSafeFilePath(rootDir: string, bucket: string, objectKey: string): string {
  const safeBucket = bucket.replace(/[^a-zA-Z0-9._-]+/g, "-")
  const baseDir = path.resolve(rootDir, safeBucket)
  const target = path.resolve(baseDir, objectKey)
  if (!target.startsWith(`${baseDir}${path.sep}`)) {
    throw new Error("Invalid private object key path.")
  }
  return target
}

export function signLocalTransferToken(payload: LocalTransferTokenPayload, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")
  const sig = createHmac("sha256", secret).update(encoded).digest("base64url")
  return `${encoded}.${sig}`
}

export function verifyLocalTransferToken(
  token: string,
  secret: string,
): LocalTransferTokenPayload | null {
  const parts = token.split(".")
  if (parts.length !== 2) return null
  const [encoded, sig] = parts
  if (!encoded || !sig) return null

  const expectedSig = createHmac("sha256", secret).update(encoded).digest("base64url")
  const sigBuf = Buffer.from(sig, "utf8")
  const expectedBuf = Buffer.from(expectedSig, "utf8")
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return null
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as LocalTransferTokenPayload
    if (!parsed || typeof parsed.exp !== "number" || parsed.exp * 1000 <= Date.now()) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

/**
 * Local private object storage adapter used in local development and test suites when S3 is unset.
 * Stores files outside public web directories and enforces HMAC-signed short-lived transfer URLs.
 */
export class LocalPrivateObjectStore implements PrivateObjectStore {
  readonly storageProvider = "local"
  readonly storageAccountId = "local-fs-default"
  readonly bucket: string
  private readonly rootDir: string
  private readonly appUrl: string
  private readonly signingSecret: string

  constructor(config: {
    readonly rootDir?: string
    readonly bucket?: string
    readonly appUrl: string
    readonly signingSecret: string
  }) {
    this.rootDir =
      config.rootDir ?? path.resolve(process.cwd(), ".data", "shipswift-private-objects")
    this.bucket = config.bucket ?? "shipswift-local-private"
    this.appUrl = config.appUrl.replace(/\/+$/, "")
    this.signingSecret = config.signingSecret
  }

  async authorizeUpload(input: {
    readonly objectKey: string
    readonly mimeType: string
    readonly sizeBytes: number
    readonly expiresInSeconds: number
  }): Promise<PrivateUploadAuthorization> {
    const expiresAt = new Date(Date.now() + input.expiresInSeconds * 1000)
    const token = signLocalTransferToken(
      {
        op: "upload",
        bucket: this.bucket,
        objectKey: input.objectKey,
        mimeType: input.mimeType,
        maxBytes: input.sizeBytes,
        exp: Math.floor(expiresAt.getTime() / 1000),
      },
      this.signingSecret,
    )

    return {
      uploadUrl: `${this.appUrl}/api/v1/documents/transfer/${token}`,
      method: "PUT",
      headers: { "Content-Type": input.mimeType },
      expiresAt,
    }
  }

  async writeObjectBytes(input: {
    readonly bucket: string
    readonly objectKey: string
    readonly bytes: Uint8Array
    readonly mimeType?: string
  }): Promise<void> {
    const target = resolveSafeFilePath(this.rootDir, input.bucket, input.objectKey)
    await mkdir(path.dirname(target), { recursive: true })
    try {
      await writeFile(target, input.bytes, { flag: "wx" })
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code
      if (code === "EEXIST") {
        throw new ConflictError(
          "Private object already exists and cannot be overwritten.",
          "object_already_exists",
        )
      }
      throw error
    }
  }

  async inspectObject(input: {
    readonly bucket: string
    readonly objectKey: string
  }): Promise<StoredObjectInspection> {
    const target = resolveSafeFilePath(this.rootDir, input.bucket, input.objectKey)
    try {
      const stats = await stat(target)
      return {
        exists: stats.isFile(),
        sizeBytes: stats.size,
      }
    } catch {
      return { exists: false, sizeBytes: 0 }
    }
  }

  async readObjectBytes(input: {
    readonly bucket: string
    readonly objectKey: string
    readonly maxBytes?: number
  }): Promise<Uint8Array> {
    const target = resolveSafeFilePath(this.rootDir, input.bucket, input.objectKey)
    const content = await readFile(target)
    if (input.maxBytes && content.byteLength > input.maxBytes) {
      return content.subarray(0, input.maxBytes)
    }
    return content
  }

  async issueDownloadAccess(input: {
    readonly bucket: string
    readonly objectKey: string
    readonly fileName: string
    readonly mimeType: string
    readonly expiresInSeconds: number
    readonly expectedChecksumSha256?: string | null
  }): Promise<PrivateDownloadAccess> {
    const expiresAt = new Date(Date.now() + input.expiresInSeconds * 1000)
    const token = signLocalTransferToken(
      {
        op: "download",
        bucket: input.bucket,
        objectKey: input.objectKey,
        mimeType: input.mimeType,
        fileName: sanitizeFileName(input.fileName),
        ...(input.expectedChecksumSha256
          ? { expectedChecksumSha256: input.expectedChecksumSha256 }
          : {}),
        exp: Math.floor(expiresAt.getTime() / 1000),
      },
      this.signingSecret,
    )

    return {
      downloadUrl: `${this.appUrl}/api/v1/documents/transfer/${token}`,
      expiresAt,
    }
  }

  async removeObject(input: {
    readonly bucket: string
    readonly objectKey: string
  }): Promise<void> {
    const target = resolveSafeFilePath(this.rootDir, input.bucket, input.objectKey)
    await rm(target, { force: true })
  }
}
