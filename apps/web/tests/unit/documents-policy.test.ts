import { randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import type { S3Client } from "@aws-sdk/client-s3"
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3"
import type { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import { afterEach, describe, expect, it } from "vitest"

import { createDefaultObjectStore } from "@/server/composition/documents"
import { resetServerEnvCache } from "@/server/config/env"
import type { PrivateObjectStore } from "@/server/modules/documents/application/ports"
import { rescanQuarantinedDocuments } from "@/server/modules/documents/application/use-cases"
import {
  assertActorCanWriteDocument,
  assertDocumentDownloadAllowed,
  assertDocumentReviewAllowed,
  buildPrivateObjectKey,
  type DocumentInternal,
  inspectDocumentBytes,
  projectDocumentForActor,
  validateDocumentUploadCandidate,
} from "@/server/modules/documents/domain/document"
import { HttpFileScanner } from "@/server/modules/documents/infrastructure/local-file-scanner"
import {
  LocalPrivateObjectStore,
  verifyLocalTransferToken,
} from "@/server/modules/documents/infrastructure/local-private-object-store"
import { S3PrivateObjectStore } from "@/server/modules/documents/infrastructure/s3-private-object-store"
import type { ActorSessionContext } from "@/server/modules/identity/domain/access"
import {
  AuthorizationError,
  ConflictError,
  ValidationError,
} from "@/server/modules/identity/domain/errors"

function makeActor(overrides: Partial<ActorSessionContext> = {}): ActorSessionContext {
  return {
    userId: "user-1",
    email: "user@example.com",
    name: "Test User",
    emailVerified: true,
    staffRole: "none",
    twoFactorEnabled: false,
    sessionId: "sess-1",
    sessionTwoFactorVerifiedAt: null,
    deletedAt: null,
    activeCompanyId: "company-sender",
    memberships: [
      {
        membershipId: "mem-1",
        companyId: "company-sender",
        companyName: "Sender Co",
        role: "customer_admin",
        status: "active",
      },
    ],
    staffAssignedCompanyIds: [],
    ...overrides,
  }
}

function makeDoc(overrides: Partial<DocumentInternal> = {}): DocumentInternal {
  const now = new Date("2026-12-13T10:00:00Z")
  return {
    id: "doc-1",
    reference: "DOC-1001",
    companyId: "company-sender",
    companyName: "Sender Co",
    shipmentId: "ship-1",
    shipmentReference: "SS-1001",
    bookingId: null,
    invoiceId: null,
    claimId: null,
    ticketId: null,
    title: "Commercial Invoice",
    category: "commercial_document",
    reviewStatus: "awaiting_review",
    reviewNote: null,
    reviewedAt: null,
    currentVersionNumber: 1,
    createdById: "user-1",
    shipmentPartyRolesForCompany: ["sender"],
    activeShipmentParties: [
      { companyId: "company-sender", role: "sender" },
      { companyId: "company-recipient", role: "recipient" },
      { companyId: "company-payer", role: "payer" },
    ],
    versions: [
      {
        id: "ver-1",
        documentId: "doc-1",
        versionNumber: 1,
        fileName: "invoice.pdf",
        mimeType: "application/pdf",
        sizeBytes: 128,
        checksumSha256: null,
        storageProvider: "local",
        storageAccountId: "local-fs-default",
        bucket: "shipswift-local-private",
        objectKey: "company-sender/doc-1/v1/invoice.pdf",
        uploadStatus: "uploaded",
        scanStatus: "clean",
        scanSummary: "Clean PDF signature verified.",
        scannedAt: now,
        uploadedById: "user-1",
        uploadedAt: now,
        createdAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
}

function runPrivateObjectStoreContract(
  label: string,
  createStore: () => Promise<{
    readonly store: PrivateObjectStore
    readonly putBytes: (objectKey: string, bytes: Uint8Array, mimeType: string) => Promise<void>
    readonly cleanup: () => Promise<void>
  }>,
) {
  describe(`${label} PrivateObjectStore contract`, () => {
    let cleanupFn: (() => Promise<void>) | null = null

    afterEach(async () => {
      if (cleanupFn) {
        await cleanupFn()
        cleanupFn = null
      }
    })

    it("authorizes upload, inspects uploaded bytes, reads bytes, issues expiring download, and deletes", async () => {
      const fixture = await createStore()
      cleanupFn = fixture.cleanup
      const objectKey = `company-a/${randomUUID()}/v1/packing-list.pdf`
      const sampleBytes = new Uint8Array(Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n", "utf8"))

      const missing = await fixture.store.inspectObject({
        bucket: fixture.store.bucket,
        objectKey,
      })
      expect(missing.exists).toBe(false)

      const auth = await fixture.store.authorizeUpload({
        objectKey,
        mimeType: "application/pdf",
        sizeBytes: sampleBytes.byteLength,
        expiresInSeconds: 300,
      })
      expect(auth.method).toBe("PUT")
      expect(auth.uploadUrl).toContain("http")
      expect(auth.headers["Content-Type"]).toBe("application/pdf")

      await fixture.putBytes(objectKey, sampleBytes, "application/pdf")

      const present = await fixture.store.inspectObject({
        bucket: fixture.store.bucket,
        objectKey,
      })
      expect(present.exists).toBe(true)
      expect(present.sizeBytes).toBe(sampleBytes.byteLength)

      const readBack = await fixture.store.readObjectBytes({
        bucket: fixture.store.bucket,
        objectKey,
      })
      expect(Buffer.from(readBack).equals(Buffer.from(sampleBytes))).toBe(true)

      const download = await fixture.store.issueDownloadAccess({
        bucket: fixture.store.bucket,
        objectKey,
        fileName: "packing-list.pdf",
        mimeType: "application/pdf",
        expiresInSeconds: 300,
      })
      expect(download.downloadUrl).toContain("http")
      expect(download.expiresAt.getTime()).toBeGreaterThan(Date.now())

      await fixture.store.removeObject({ bucket: fixture.store.bucket, objectKey })
      const afterRemove = await fixture.store.inspectObject({
        bucket: fixture.store.bucket,
        objectKey,
      })
      expect(afterRemove.exists).toBe(false)
    })
  })
}

describe("R4 documents domain policies", () => {
  it("validates allowed MIME types and file sizes strictly", () => {
    expect(() =>
      validateDocumentUploadCandidate({
        fileName: "malware.exe",
        mimeType: "application/x-msdownload",
        sizeBytes: 1024,
      }),
    ).toThrow(ValidationError)

    expect(() =>
      validateDocumentUploadCandidate({
        fileName: "empty.pdf",
        mimeType: "application/pdf",
        sizeBytes: 0,
      }),
    ).toThrow(ValidationError)

    expect(() =>
      validateDocumentUploadCandidate({
        fileName: "huge.pdf",
        mimeType: "application/pdf",
        sizeBytes: 11 * 1024 * 1024,
      }),
    ).toThrow(ValidationError)

    expect(() =>
      validateDocumentUploadCandidate({
        fileName: "invoice.pdf",
        mimeType: "application/pdf",
        sizeBytes: 2048,
      }),
    ).not.toThrow()
  })

  it("inspects magic bytes and flags EICAR or disguised payloads as infected", () => {
    const cleanPdf = new Uint8Array(Buffer.from("%PDF-1.7\n1 0 obj\n", "utf8"))
    expect(
      inspectDocumentBytes({ bytes: cleanPdf, declaredMimeType: "application/pdf" }).status,
    ).toBe("clean")

    const eicar = new Uint8Array(
      Buffer.from("X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*", "utf8"),
    )
    expect(inspectDocumentBytes({ bytes: eicar, declaredMimeType: "application/pdf" }).status).toBe(
      "infected",
    )

    const disguisedExe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00])
    expect(
      inspectDocumentBytes({ bytes: disguisedExe, declaredMimeType: "application/pdf" }).status,
    ).toBe("infected")

    const activePdf = new Uint8Array(
      Buffer.from("%PDF-1.7\n1 0 obj\n<< /OpenAction << /S /JavaScript >> >>\n", "utf8"),
    )
    expect(
      inspectDocumentBytes({ bytes: activePdf, declaredMimeType: "application/pdf" }).status,
    ).toBe("infected")

    const lateEicar = new Uint8Array(
      Buffer.from(
        `%PDF-1.7\n${"A".repeat(400)}\nX5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*`,
        "utf8",
      ),
    )
    expect(
      inspectDocumentBytes({ bytes: lateEicar, declaredMimeType: "application/pdf" }).status,
    ).toBe("infected")
  })

  it("blocks document compliance approval until current version is uploaded and clean", () => {
    const cleanDoc = makeDoc()
    expect(() => assertDocumentReviewAllowed(cleanDoc, "approved")).not.toThrow()

    const quarantinedDoc = makeDoc({
      versions: [{ ...makeDoc().versions[0]!, scanStatus: "infected" }],
    })
    expect(() => assertDocumentReviewAllowed(quarantinedDoc, "approved")).toThrow(ConflictError)
    expect(() => assertDocumentReviewAllowed(quarantinedDoc, "changes_requested")).not.toThrow()

    const pendingUploadDoc = makeDoc({
      versions: [
        { ...makeDoc().versions[0]!, uploadStatus: "pending_upload", scanStatus: "pending" },
      ],
    })
    expect(() => assertDocumentReviewAllowed(pendingUploadDoc, "approved")).toThrow(ConflictError)
  })

  it("refuses silent S3 fallback when STORAGE_PROVIDER=s3 lacks credentials", () => {
    const prevProvider = process.env.STORAGE_PROVIDER
    const prevBucket = process.env.S3_BUCKET
    process.env.STORAGE_PROVIDER = "s3"
    delete process.env.S3_BUCKET
    resetServerEnvCache()
    try {
      expect(() => createDefaultObjectStore()).toThrow(/S3_BUCKET/)
    } finally {
      if (prevProvider === undefined) delete process.env.STORAGE_PROVIDER
      else process.env.STORAGE_PROVIDER = prevProvider
      if (prevBucket === undefined) delete process.env.S3_BUCKET
      else process.env.S3_BUCKET = prevBucket
      resetServerEnvCache()
    }
  })

  it("prevents overwriting an existing local private object and fails HTTP scanner closed on error", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "shipswift-immut-"))
    try {
      const store = new LocalPrivateObjectStore({
        rootDir: dir,
        bucket: "b",
        appUrl: "http://localhost:3000",
        signingSecret: "s",
      })
      await store.writeObjectBytes({
        bucket: "b",
        objectKey: "k/file.pdf",
        bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      })
      await expect(
        store.writeObjectBytes({
          bucket: "b",
          objectKey: "k/file.pdf",
          bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
        }),
      ).rejects.toThrow(ConflictError)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }

    const unreachableScanner = new HttpFileScanner({
      endpointUrl: "http://127.0.0.1:1/scan",
    })
    const res = await unreachableScanner.scanObject({
      bytes: new Uint8Array(Buffer.from("%PDF-1.4\n", "utf8")),
      fileName: "test.pdf",
      mimeType: "application/pdf",
      sizeBytes: 9,
    })
    expect(res.status).toBe("unavailable")
  })

  it("denies downloads fail-closed for quarantined, unavailable, pending, or incomplete uploads", () => {
    for (const scanStatus of ["infected", "unavailable", "pending"] as const) {
      expect(() =>
        assertDocumentDownloadAllowed({
          uploadStatus: "uploaded",
          scanStatus,
        }),
      ).toThrow(ConflictError)
    }
  })

  it("enforces shipment party-role scoping and blocks cross-company or config_admin access", () => {
    const doc = makeDoc({ category: "commercial_document" })

    const senderActor = makeActor()
    expect(projectDocumentForActor(doc, senderActor).id).toBe("doc-1")

    const recipientActor = makeActor({
      activeCompanyId: "company-recipient",
      memberships: [
        {
          membershipId: "mem-2",
          companyId: "company-recipient",
          companyName: "Recipient Co",
          role: "customer_member",
          status: "active",
        },
      ],
    })
    const deliveryDoc = makeDoc({ category: "delivery_document" })
    expect(projectDocumentForActor(deliveryDoc, recipientActor).id).toBe("doc-1")
    expect(() => projectDocumentForActor(doc, recipientActor)).toThrow(AuthorizationError)

    const payerDoc = makeDoc({ category: "billing_document" })
    expect(() => projectDocumentForActor(payerDoc, recipientActor)).toThrow(AuthorizationError)

    const payerActor = makeActor({
      activeCompanyId: "company-payer",
      memberships: [
        {
          membershipId: "mem-3",
          companyId: "company-payer",
          companyName: "Payer Co",
          role: "customer_member",
          status: "active",
        },
      ],
    })
    expect(projectDocumentForActor(payerDoc, payerActor).id).toBe("doc-1")

    const configAdmin = makeActor({
      staffRole: "config_admin",
      twoFactorEnabled: true,
      sessionTwoFactorVerifiedAt: new Date(),
      staffAssignedCompanyIds: ["company-sender"],
    })
    expect(() => projectDocumentForActor(doc, configAdmin)).toThrow(AuthorizationError)
  })
})

runPrivateObjectStoreContract("LocalPrivateObjectStore", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "shipswift-local-store-"))
  const store = new LocalPrivateObjectStore({
    rootDir: dir,
    bucket: "unit-local-bucket",
    appUrl: "http://localhost:3000",
    signingSecret: "unit-signing-secret",
  })

  return {
    store,
    async putBytes(objectKey, bytes) {
      await store.writeObjectBytes({ bucket: store.bucket, objectKey, bytes })
    },
    async cleanup() {
      await rm(dir, { recursive: true, force: true })
    },
  }
})

describe("LocalPrivateObjectStore token signing", () => {
  it("rejects tampered HMAC transfer tokens", async () => {
    const store = new LocalPrivateObjectStore({
      bucket: "b",
      appUrl: "http://localhost:3000",
      signingSecret: "secret-a",
    })
    const access = await store.issueDownloadAccess({
      bucket: "b",
      objectKey: "company/doc/v1/file.pdf",
      fileName: "file.pdf",
      mimeType: "application/pdf",
      expiresInSeconds: 60,
    })
    const token = access.downloadUrl.split("/").pop() ?? ""
    expect(verifyLocalTransferToken(token, "secret-a")?.op).toBe("download")
    expect(verifyLocalTransferToken(token, "wrong-secret")).toBeNull()
  })

  it("pins S3 presigned download URLs to expected ETag and VersionId", async () => {
    const capturedCommands: unknown[] = []
    const fakeClient = {
      async send(command: unknown) {
        if (command instanceof HeadObjectCommand) {
          return {
            ContentLength: 24,
            ContentType: "application/pdf",
            ETag: '"etag-abc-123"',
            VersionId: "ver-s3-1",
          }
        }
        throw new Error("Unexpected command")
      },
    } as unknown as S3Client
    const fakePresigner = (async (_client: unknown, command: unknown) => {
      capturedCommands.push((command as { input: unknown }).input)
      return "https://s3.example.test/pinned-download"
    }) as unknown as typeof getSignedUrl

    const store = new S3PrivateObjectStore({
      bucket: "unit-s3-bucket",
      region: "eu-west-1",
      accessKeyId: "AKIAUNIT",
      secretAccessKey: "secret",
      client: fakeClient,
      presigner: fakePresigner,
    })

    const inspected = await store.inspectObject({
      bucket: "unit-s3-bucket",
      objectKey: "doc/k.pdf",
    })
    expect(inspected.eTag).toBe('"etag-abc-123"')
    expect(inspected.versionId).toBe("ver-s3-1")

    const access = await store.issueDownloadAccess({
      bucket: "unit-s3-bucket",
      objectKey: "doc/k.pdf",
      fileName: "k.pdf",
      mimeType: "application/pdf",
      expiresInSeconds: 60,
      expectedETag: inspected.eTag,
      expectedVersionId: inspected.versionId,
    })
    expect(access.headers).toEqual({ "If-Match": inspected.eTag })
    expect(capturedCommands[0]).toMatchObject({
      Bucket: "unit-s3-bucket",
      Key: "doc/k.pdf",
      IfMatch: '"etag-abc-123"',
      VersionId: "ver-s3-1",
    })
  })
})

runPrivateObjectStoreContract("S3PrivateObjectStore (SDK mock)", async () => {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string }>()
  const fakeClient = {
    async send(command: unknown) {
      if (command instanceof PutObjectCommand) {
        const key = `${command.input.Bucket}:${command.input.Key}`
        objects.set(key, {
          bytes: new Uint8Array(command.input.Body as Uint8Array),
          contentType: command.input.ContentType ?? "application/octet-stream",
        })
        return {}
      }
      if (command instanceof HeadObjectCommand) {
        const key = `${command.input.Bucket}:${command.input.Key}`
        const found = objects.get(key)
        if (!found) {
          const err = new Error("NotFound") as Error & { name: string }
          err.name = "NotFound"
          throw err
        }
        return { ContentLength: found.bytes.byteLength, ContentType: found.contentType }
      }
      if (command instanceof GetObjectCommand) {
        const key = `${command.input.Bucket}:${command.input.Key}`
        const found = objects.get(key)
        if (!found) {
          throw new Error("Missing object")
        }
        return {
          Body: {
            async transformToByteArray() {
              return found.bytes
            },
          },
        }
      }
      if (command instanceof DeleteObjectCommand) {
        objects.delete(`${command.input.Bucket}:${command.input.Key}`)
        return {}
      }
      throw new Error("Unexpected S3 command")
    },
  } as unknown as S3Client

  const fakePresigner = (async (
    _client: unknown,
    command: unknown,
    options: { expiresIn?: number },
  ) => {
    const input = (command as { input: { Bucket: string; Key: string } }).input
    return `https://s3.example.test/${input.Bucket}/${encodeURIComponent(input.Key)}?exp=${options.expiresIn ?? 300}`
  }) as unknown as typeof getSignedUrl

  const store = new S3PrivateObjectStore({
    bucket: "unit-s3-bucket",
    region: "eu-west-1",
    accessKeyId: "AKIAUNIT",
    secretAccessKey: "secret",
    client: fakeClient,
    presigner: fakePresigner,
  })

  return {
    store,
    async putBytes(objectKey, bytes, contentType) {
      objects.set(`${store.bucket}:${objectKey}`, { bytes, contentType })
    },
    async cleanup() {
      objects.clear()
    },
  }
})

describe("R4 documents hardening policies & quarantine rescan", () => {
  it("generates unique non-colliding private object keys across concurrent authorizations", () => {
    const k1 = buildPrivateObjectKey({
      companyId: "comp-1",
      documentId: "doc-1",
      versionNumber: 1,
      fileName: "packing.pdf",
    })
    const k2 = buildPrivateObjectKey({
      companyId: "comp-1",
      documentId: "doc-1",
      versionNumber: 1,
      fileName: "packing.pdf",
    })
    expect(k1).not.toBe(k2)
    expect(k1).toMatch(/^private\/comp-1\/doc-1\/v1-[0-9a-f]+\/packing\.pdf$/)
  })

  it("enforces shipment party-role category restrictions on writes as well as reads", () => {
    const recipientActor = makeActor({
      activeCompanyId: "company-recipient",
      memberships: [
        {
          membershipId: "mem-r",
          companyId: "company-recipient",
          companyName: "Recipient Co",
          role: "customer_member",
          status: "active",
        },
      ],
    })

    const commercialDoc = makeDoc({ category: "commercial_document" })
    expect(() => assertActorCanWriteDocument(commercialDoc, recipientActor)).toThrow(
      AuthorizationError,
    )

    const deliveryDoc = makeDoc({ category: "delivery_document" })
    expect(() => assertActorCanWriteDocument(deliveryDoc, recipientActor)).not.toThrow()
  })

  it("rescans unavailable quarantined documents to clean when scanner recovers", async () => {
    const cleanPdf = new Uint8Array(Buffer.from("%PDF-1.4\n%%EOF\n", "utf8"))
    const recorded: Array<{ scanStatus: string; versionId: string }> = []

    const fakeRepo = {
      listQuarantinedVersionsForRescan: async () => [
        {
          documentId: "doc-1",
          versionId: "ver-1",
          versionNumber: 1,
          fileName: "bill.pdf",
          mimeType: "application/pdf",
          sizeBytes: cleanPdf.byteLength,
          checksumSha256: null,
          storageProvider: "local",
          storageAccountId: "local-fs-default",
          bucket: "unit-bucket",
          objectKey: "private/comp-1/doc-1/v1/bill.pdf",
        },
      ],
      recordUploadScanResultAtomic: async (input: { scanStatus: string; versionId: string }) => {
        recorded.push({ scanStatus: input.scanStatus, versionId: input.versionId })
        return makeDoc()
      },
    }

    const fakeStore: PrivateObjectStore = {
      storageProvider: "local",
      storageAccountId: "local-fs-default",
      bucket: "unit-bucket",
      authorizeUpload: async () => {
        throw new Error("unused")
      },
      writeObjectBytes: async () => {},
      inspectObject: async () => ({ exists: true, sizeBytes: cleanPdf.byteLength }),
      readObjectBytes: async () => cleanPdf,
      issueDownloadAccess: async () => {
        throw new Error("unused")
      },
      removeObject: async () => {},
    }

    const summary = await rescanQuarantinedDocuments({
      repo: fakeRepo as never,
      defaultObjectStore: fakeStore,
      resolveObjectStore: () => fakeStore,
      scanner: {
        provider: "http-scanner",
        scanObject: async () => ({ status: "clean", summary: "Clean on retry" }),
      },
    })

    expect(summary).toEqual({ scanned: 1, resolved: 1, infected: 0 })
    expect(recorded).toEqual([{ scanStatus: "clean", versionId: "ver-1" }])
  })
})
