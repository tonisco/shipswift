import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"

import type {
  PrivateDownloadAccess,
  PrivateObjectStore,
  PrivateUploadAuthorization,
  StoredObjectInspection,
} from "../application/ports"
import { sanitizeFileName } from "../domain/document"

export interface S3PrivateObjectStoreConfig {
  readonly bucket: string
  readonly region: string
  readonly endpoint?: string
  readonly accessKeyId: string
  readonly secretAccessKey: string
  readonly accountId?: string
  readonly client?: S3Client
  readonly presigner?: typeof getSignedUrl
}

/**
 * AWS S3 / S3-compatible PrivateObjectStore adapter.
 */
export class S3PrivateObjectStore implements PrivateObjectStore {
  readonly storageProvider = "s3"
  readonly storageAccountId: string
  readonly bucket: string
  private readonly client: S3Client
  private readonly presigner: typeof getSignedUrl

  constructor(config: S3PrivateObjectStoreConfig) {
    this.bucket = config.bucket
    this.storageAccountId = config.accountId ?? `${config.region}:${config.bucket}`
    this.client =
      config.client ??
      new S3Client({
        region: config.region,
        ...(config.endpoint ? { endpoint: config.endpoint, forcePathStyle: true } : {}),
        credentials: {
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        },
      })
    this.presigner = config.presigner ?? getSignedUrl
  }

  async authorizeUpload(input: {
    readonly objectKey: string
    readonly mimeType: string
    readonly sizeBytes: number
    readonly expiresInSeconds: number
  }): Promise<PrivateUploadAuthorization> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: input.objectKey,
      ContentType: input.mimeType,
      ContentLength: input.sizeBytes,
    })
    const uploadUrl = await this.presigner(this.client, command, {
      expiresIn: input.expiresInSeconds,
    })
    return {
      uploadUrl,
      method: "PUT",
      headers: { "Content-Type": input.mimeType },
      expiresAt: new Date(Date.now() + input.expiresInSeconds * 1000),
    }
  }

  async writeObjectBytes(input: {
    readonly bucket: string
    readonly objectKey: string
    readonly bytes: Uint8Array
    readonly mimeType?: string
  }): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: input.bucket,
        Key: input.objectKey,
        Body: input.bytes,
        ContentType: input.mimeType ?? "application/octet-stream",
        ContentLength: input.bytes.byteLength,
      }),
    )
  }

  async inspectObject(input: {
    readonly bucket: string
    readonly objectKey: string
  }): Promise<StoredObjectInspection> {
    try {
      const head = await this.client.send(
        new HeadObjectCommand({
          Bucket: input.bucket,
          Key: input.objectKey,
        }),
      )
      return {
        exists: true,
        sizeBytes: Number(head.ContentLength ?? 0),
        contentType: head.ContentType,
        ...(head.ETag ? { eTag: head.ETag } : {}),
        ...(head.VersionId ? { versionId: head.VersionId } : {}),
      }
    } catch (error) {
      const err = error as { name?: string; $metadata?: { httpStatusCode?: number } }
      if (err?.name === "NotFound" || err?.$metadata?.httpStatusCode === 404) {
        return { exists: false, sizeBytes: 0 }
      }
      throw new Error("Unable to inspect private S3 object.")
    }
  }

  async readObjectBytes(input: {
    readonly bucket: string
    readonly objectKey: string
    readonly maxBytes?: number
  }): Promise<Uint8Array> {
    const res = await this.client.send(
      new GetObjectCommand({
        Bucket: input.bucket,
        Key: input.objectKey,
        ...(input.maxBytes ? { Range: `bytes=0-${input.maxBytes - 1}` } : {}),
      }),
    )
    if (!res.Body) {
      throw new Error("Empty body returned from S3 object store.")
    }
    return res.Body.transformToByteArray()
  }

  async issueDownloadAccess(input: {
    readonly bucket: string
    readonly objectKey: string
    readonly fileName: string
    readonly mimeType: string
    readonly expiresInSeconds: number
    readonly expectedChecksumSha256?: string | null
    readonly expectedETag?: string
    readonly expectedVersionId?: string
  }): Promise<PrivateDownloadAccess> {
    const safeFileName = sanitizeFileName(input.fileName)
    const command = new GetObjectCommand({
      Bucket: input.bucket,
      Key: input.objectKey,
      ResponseContentDisposition: `attachment; filename="${safeFileName}"`,
      ResponseContentType: input.mimeType,
      ...(input.expectedETag ? { IfMatch: input.expectedETag } : {}),
      ...(input.expectedVersionId ? { VersionId: input.expectedVersionId } : {}),
    })
    const downloadUrl = await this.presigner(this.client, command, {
      expiresIn: input.expiresInSeconds,
    })
    return {
      downloadUrl,
      ...(input.expectedETag ? { headers: { "If-Match": input.expectedETag } } : {}),
      expiresAt: new Date(Date.now() + input.expiresInSeconds * 1000),
    }
  }

  async removeObject(input: {
    readonly bucket: string
    readonly objectKey: string
  }): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: input.bucket,
        Key: input.objectKey,
      }),
    )
  }
}
