"use client"

import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { type FormEvent, useRef, useState } from "react"

import { DOCUMENT_CATEGORIES, DOCUMENT_REVIEW_STATUSES } from "@/contracts/documents"
import { WebApiError, webApiFetch } from "@/lib/client-api"
import type {
  DocumentCategory,
  DocumentReviewStatus,
  DocumentView,
} from "@/server/modules/documents/domain/document"

export interface DocumentCompanyOption {
  readonly id: string
  readonly name: string
}

export interface DocumentShipmentOption {
  readonly id: string
  readonly reference: string
  readonly companyId: string
}

function generateIdempotencyKey(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return "Not set"
  const date = typeof value === "string" ? new Date(value) : value
  if (Number.isNaN(date.getTime())) return "Not set"
  return date.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function scanBadgeClass(status: string): string {
  switch (status) {
    case "clean":
      return "border-emerald-200 bg-emerald-50 text-emerald-900"
    case "infected":
    case "unavailable":
      return "border-red-200 bg-red-50 text-red-900"
    default:
      return "border-amber-200 bg-amber-50 text-amber-900"
  }
}

function reviewBadgeClass(status: string): string {
  switch (status) {
    case "approved":
      return "border-emerald-200 bg-emerald-50 text-emerald-900"
    case "changes_requested":
      return "border-red-200 bg-red-50 text-red-900"
    default:
      return "border-amber-200 bg-amber-50 text-amber-900"
  }
}

async function computeFileSha256Hex(file: File): Promise<string | undefined> {
  if (typeof window === "undefined" || !window.crypto?.subtle) {
    return undefined
  }
  const buffer = await file.arrayBuffer()
  const hashBuffer = await window.crypto.subtle.digest("SHA-256", buffer)
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

export function DocumentsDirectoryView({
  portal,
  initialDocuments,
  initialQuery,
  initialStatus,
  initialCategory,
}: {
  readonly portal: "client" | "admin"
  readonly initialDocuments: readonly DocumentView[]
  readonly initialQuery?: string
  readonly initialStatus?: string
  readonly initialCategory?: string
}) {
  const router = useRouter()
  const base = `/${portal}`
  const [search, setSearch] = useState(initialQuery ?? "")
  const [reviewStatus, setReviewStatus] = useState(initialStatus ?? "")
  const [category, setCategory] = useState(initialCategory ?? "")

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const params = new URLSearchParams()
    if (search.trim()) params.set("q", search.trim())
    if (reviewStatus) params.set("reviewStatus", reviewStatus)
    if (category) params.set("category", category)
    const qs = params.toString()
    router.push(`${base}/documents${qs ? `?${qs}` : ""}`)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 rounded-xl border border-border bg-white p-5 sm:flex-row sm:items-end sm:justify-between">
        <form onSubmit={applyFilters} className="grid flex-1 gap-3 sm:grid-cols-4">
          <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Search
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Reference, title, company"
              className="mt-1 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy focus:border-primary focus:outline-none"
            />
          </label>
          <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Review status
            <select
              value={reviewStatus}
              onChange={(e) => setReviewStatus(e.target.value)}
              className="mt-1 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy focus:border-primary focus:outline-none"
            >
              <option value="">All review statuses</option>
              {DOCUMENT_REVIEW_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Category
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy focus:border-primary focus:outline-none"
            >
              <option value="">All categories</option>
              {DOCUMENT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              className="h-11 w-full rounded-lg border border-border bg-white px-4 text-sm font-semibold text-navy hover:bg-surface"
            >
              Filter
            </button>
          </div>
        </form>

        <Link
          href={`${base}/documents/upload`}
          className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:opacity-95"
        >
          <Upload className="h-4 w-4" aria-hidden="true" />
          Upload document
        </Link>
      </div>

      {initialDocuments.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-white p-8 text-center">
          <FileText className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
          <h2 className="mt-3 text-base font-bold text-navy">No documents match this view</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Upload cargo invoices, packing lists, transport papers, delivery notes, or claim
            evidence to scan and store them privately.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-white">
          <div className="divide-y divide-border">
            {initialDocuments.map((doc) => {
              const latest = doc.versions[doc.versions.length - 1]
              return (
                <div
                  key={doc.id}
                  className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-muted-foreground">
                        {doc.reference}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${reviewBadgeClass(doc.reviewStatus)}`}
                      >
                        {doc.reviewStatus.replace(/_/g, " ")}
                      </span>
                      {latest ? (
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${scanBadgeClass(latest.scanStatus)}`}
                        >
                          Scan: {latest.scanStatus}
                        </span>
                      ) : null}
                    </div>
                    <h2 className="truncate text-base font-bold text-navy">
                      <Link href={`${base}/documents/${doc.id}`} className="hover:underline">
                        {doc.title}
                      </Link>
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      {doc.companyName} · {doc.category.replace(/_/g, " ")} · v
                      {doc.currentVersionNumber}
                      {latest ? ` (${latest.fileName}, ${formatBytes(latest.sizeBytes)})` : ""}
                      {doc.shipmentReference ? ` · Shipment ${doc.shipmentReference}` : ""}
                    </p>
                  </div>
                  <Link
                    href={`${base}/documents/${doc.id}`}
                    className="inline-flex h-11 shrink-0 items-center justify-center rounded-lg border border-border bg-surface px-4 text-sm font-semibold text-navy hover:bg-white"
                  >
                    Open document
                  </Link>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

export function DocumentUploadView({
  portal,
  companies,
  shipments,
  defaultCompanyId,
  defaultShipmentId,
  defaultBookingId,
  defaultInvoiceId,
  defaultClaimId,
  defaultTicketId,
}: {
  readonly portal: "client" | "admin"
  readonly companies: readonly DocumentCompanyOption[]
  readonly shipments: readonly DocumentShipmentOption[]
  readonly defaultCompanyId?: string
  readonly defaultShipmentId?: string
  readonly defaultBookingId?: string
  readonly defaultInvoiceId?: string
  readonly defaultClaimId?: string
  readonly defaultTicketId?: string
}) {
  const base = `/${portal}`
  const idempotencyRef = useRef<string | null>(null)

  const [companyId, setCompanyId] = useState(defaultCompanyId ?? companies[0]?.id ?? "")
  const [shipmentId, setShipmentId] = useState(defaultShipmentId ?? "")
  const [title, setTitle] = useState("")
  const [category, setCategory] = useState<DocumentCategory>("cargo_document")
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [uploadedDoc, setUploadedDoc] = useState<DocumentView | null>(null)

  const filteredShipments = companyId
    ? shipments.filter((s) => s.companyId === companyId)
    : shipments

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    if (!selectedFile) {
      setError("Choose a PDF, PNG, JPEG, or CSV file to upload.")
      return
    }
    if (!idempotencyRef.current) {
      idempotencyRef.current = generateIdempotencyKey("doc-up")
    }

    setUploading(true)
    try {
      const initRes = await webApiFetch<{
        readonly document: DocumentView
        readonly upload: {
          readonly uploadUrl: string
          readonly method: "PUT"
          readonly headers: Readonly<Record<string, string>>
        }
        readonly versionId: string
      }>("/documents/uploads", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyRef.current },
        body: JSON.stringify({
          ...(companyId ? { companyId } : {}),
          ...(shipmentId ? { shipmentId } : {}),
          ...(defaultBookingId ? { bookingId: defaultBookingId } : {}),
          ...(defaultInvoiceId ? { invoiceId: defaultInvoiceId } : {}),
          ...(defaultClaimId ? { claimId: defaultClaimId } : {}),
          ...(defaultTicketId ? { ticketId: defaultTicketId } : {}),
          title: title.trim() || selectedFile.name,
          category,
          fileName: selectedFile.name,
          mimeType: selectedFile.type || "application/pdf",
          sizeBytes: selectedFile.size,
        }),
      })

      const putResponse = await fetch(initRes.upload.uploadUrl, {
        method: initRes.upload.method,
        headers: initRes.upload.headers,
        body: selectedFile,
      })

      if (!putResponse.ok) {
        throw new Error(`Private object upload failed with HTTP ${putResponse.status}.`)
      }

      const checksumSha256 = await computeFileSha256Hex(selectedFile)
      const completed = await webApiFetch<DocumentView>(
        `/documents/${initRes.document.id}/complete`,
        {
          method: "POST",
          body: JSON.stringify({
            versionId: initRes.versionId,
            ...(checksumSha256 ? { checksumSha256 } : {}),
          }),
        },
      )

      idempotencyRef.current = null
      setUploadedDoc(completed)
    } catch (err) {
      if (err instanceof WebApiError) {
        setError(err.message)
      } else if (err instanceof Error) {
        setError(err.message)
      } else {
        setError("Document upload failed.")
      }
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
      <form
        onSubmit={handleSubmit}
        className="space-y-5 rounded-xl border border-border bg-white p-6"
      >
        <div>
          <h2 className="text-lg font-bold text-navy">Upload private document</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Files are authorized with a private short-lived URL, stored outside public web
            directories, and scanned before downloads are permitted.
          </p>
        </div>

        {error ? (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : null}

        {uploadedDoc ? (
          <div className="space-y-2 rounded-lg border border-border bg-surface p-4">
            <div className="flex items-center gap-2 text-sm font-bold text-navy">
              <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              Uploaded {uploadedDoc.reference}
            </div>
            {(() => {
              const latest = uploadedDoc.versions[uploadedDoc.versions.length - 1]
              return latest ? (
                <p className="text-xs text-muted-foreground">
                  Scan status: <strong className="uppercase">{latest.scanStatus}</strong> —{" "}
                  {latest.scanSummary ?? "Processed"}
                </p>
              ) : null
            })()}
            <Link
              href={`${base}/documents/${uploadedDoc.id}`}
              className="inline-flex h-10 items-center rounded-lg bg-navy px-4 text-xs font-semibold text-white"
            >
              View document details
            </Link>
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-semibold text-navy">
            Company
            <select
              value={companyId}
              onChange={(e) => {
                setCompanyId(e.target.value)
                setShipmentId("")
              }}
              className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy focus:border-primary focus:outline-none"
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm font-semibold text-navy">
            Linked shipment (optional)
            <select
              value={shipmentId}
              onChange={(e) => setShipmentId(e.target.value)}
              className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy focus:border-primary focus:outline-none"
            >
              <option value="">Company-level or linked record only</option>
              {filteredShipments.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.reference}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-semibold text-navy">
            Document title
            <input
              type="text"
              required
              minLength={2}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Commercial invoice or packing list"
              className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy focus:border-primary focus:outline-none"
            />
          </label>

          <label className="block text-sm font-semibold text-navy">
            Category
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as DocumentCategory)}
              className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy focus:border-primary focus:outline-none"
            >
              {DOCUMENT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="block text-sm font-semibold text-navy">
          Document file (PDF, PNG, JPEG, or CSV up to 10 MB)
          <input
            type="file"
            required
            accept=".pdf,.png,.jpg,.jpeg,.csv,application/pdf,image/png,image/jpeg,text/csv"
            onChange={(e) => {
              const file = e.target.files?.[0] ?? null
              setSelectedFile(file)
              if (file && !title.trim()) {
                setTitle(file.name.replace(/\.[^.]+$/, ""))
              }
            }}
            className="mt-1.5 block w-full rounded-lg border border-border bg-surface p-2.5 text-sm font-normal text-navy"
          />
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={uploading}
            className="inline-flex h-11 items-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            {uploading ? "Uploading & scanning..." : "Upload and scan"}
          </button>
          <Link
            href={`${base}/documents`}
            className="inline-flex h-11 items-center rounded-lg border border-border bg-white px-4 text-sm font-semibold text-navy"
          >
            Back to documents
          </Link>
        </div>
      </form>

      <aside
        aria-label="Document upload security rules"
        className="space-y-4 rounded-xl border border-border bg-white p-5"
      >
        <h3 className="text-sm font-bold tracking-wide text-navy uppercase">Security policy</h3>
        <ul className="space-y-2.5 text-sm text-muted-foreground">
          <li>Allowed types: PDF, PNG, JPEG, and CSV (max 10 MB).</li>
          <li>Every upload undergoes magic-byte validation and malware scanning before release.</li>
          <li>Quarantined or unavailable-scan files cannot be downloaded.</li>
          <li>New versions keep the exact storage provider location of earlier versions intact.</li>
        </ul>
      </aside>
    </div>
  )
}

export function DocumentDetailView({
  portal,
  initialDocument,
  canReview,
}: {
  readonly portal: "client" | "admin"
  readonly initialDocument: DocumentView
  readonly canReview: boolean
}) {
  const router = useRouter()
  const base = `/${portal}`
  const [doc, setDoc] = useState(initialDocument)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const [replacementFile, setReplacementFile] = useState<File | null>(null)
  const currentVersion = doc.versions.find((v) => v.versionNumber === doc.currentVersionNumber)
  const canApproveCurrentVersion =
    currentVersion?.uploadStatus === "uploaded" && currentVersion?.scanStatus === "clean"
  const [reviewStatus, setReviewStatus] = useState<DocumentReviewStatus>(
    canApproveCurrentVersion && doc.reviewStatus !== "changes_requested"
      ? "approved"
      : "changes_requested",
  )
  const [reviewNote, setReviewNote] = useState(doc.reviewNote ?? "")

  async function handleDownload(versionNumber: number, fileName: string) {
    setError(null)
    setMessage(null)
    setBusy(true)
    try {
      const result = await webApiFetch<{
        readonly download: {
          readonly downloadUrl: string
          readonly headers?: Record<string, string>
        }
        readonly versionNumber: number
      }>(`/documents/${doc.id}/download`, {
        method: "POST",
        body: JSON.stringify({ versionNumber }),
      })
      const response = await fetch(result.download.downloadUrl, {
        headers: result.download.headers,
        cache: "no-store",
      })
      if (!response.ok) {
        setError(
          response.status === 412
            ? "The document changed. Refresh and try again."
            : "Unable to download the document.",
        )
        return
      }
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement("a")
      link.href = url
      link.download = fileName
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setMessage(`Download started for v${result.versionNumber}.`)
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to download the document.")
    } finally {
      setBusy(false)
    }
  }

  async function handleUploadVersion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setMessage(null)
    if (!replacementFile) {
      setError("Select a replacement file.")
      return
    }
    setBusy(true)
    try {
      const initRes = await webApiFetch<{
        readonly document: DocumentView
        readonly upload: {
          readonly uploadUrl: string
          readonly method: "PUT"
          readonly headers: Readonly<Record<string, string>>
        }
        readonly versionId: string
      }>(`/documents/${doc.id}/versions`, {
        method: "POST",
        body: JSON.stringify({
          fileName: replacementFile.name,
          mimeType: replacementFile.type || "application/pdf",
          sizeBytes: replacementFile.size,
        }),
      })

      const putRes = await fetch(initRes.upload.uploadUrl, {
        method: initRes.upload.method,
        headers: initRes.upload.headers,
        body: replacementFile,
      })
      if (!putRes.ok) {
        throw new Error(`Upload failed with HTTP ${putRes.status}.`)
      }

      const checksumSha256 = await computeFileSha256Hex(replacementFile)
      const completed = await webApiFetch<DocumentView>(`/documents/${doc.id}/complete`, {
        method: "POST",
        body: JSON.stringify({
          versionId: initRes.versionId,
          ...(checksumSha256 ? { checksumSha256 } : {}),
        }),
      })
      setDoc(completed)
      setReplacementFile(null)
      setMessage(`Uploaded version v${completed.currentVersionNumber}.`)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload replacement version.")
    } finally {
      setBusy(false)
    }
  }

  async function handleReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setMessage(null)
    setBusy(true)
    try {
      const updated = await webApiFetch<DocumentView>(`/documents/${doc.id}/review`, {
        method: "POST",
        body: JSON.stringify({
          reviewStatus: reviewStatus === "changes_requested" ? "changes_requested" : "approved",
          reviewNote: reviewNote.trim() || null,
        }),
      })
      setDoc(updated)
      setMessage(`Document marked ${updated.reviewStatus.replace(/_/g, " ")}.`)
      router.refresh()
    } catch (err) {
      setError(err instanceof WebApiError ? err.message : "Unable to record document review.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
      <div className="space-y-6">
        {error ? (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
            {error}
          </div>
        ) : null}
        {message ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
            {message}
          </div>
        ) : null}

        <section className="rounded-xl border border-border bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono text-xs font-semibold text-muted-foreground">
                {doc.reference}
              </p>
              <h2 className="mt-1 text-xl font-bold text-navy">{doc.title}</h2>
            </div>
            <span
              className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold capitalize ${reviewBadgeClass(doc.reviewStatus)}`}
            >
              {doc.reviewStatus.replace(/_/g, " ")}
            </span>
          </div>

          <dl className="mt-5 grid gap-4 border-t border-border pt-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Company
              </dt>
              <dd className="mt-1 font-semibold text-navy">{doc.companyName}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Category
              </dt>
              <dd className="mt-1 font-semibold text-navy capitalize">
                {doc.category.replace(/_/g, " ")}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Linked shipment
              </dt>
              <dd className="mt-1 font-semibold text-navy">
                {doc.shipmentId ? (
                  <Link href={`${base}/shipments/${doc.shipmentId}`} className="underline">
                    {doc.shipmentReference ?? doc.shipmentId}
                  </Link>
                ) : (
                  "None"
                )}
              </dd>
            </div>
          </dl>

          {doc.reviewNote ? (
            <div className="mt-4 rounded-lg border border-border bg-surface p-3 text-sm text-navy">
              <strong>Operations review note:</strong> {doc.reviewNote}
            </div>
          ) : null}
        </section>

        <section className="rounded-xl border border-border bg-white p-6">
          <h3 className="text-base font-bold text-navy">Version history & scan status</h3>
          <div className="mt-4 divide-y divide-border">
            {doc.versions.map((ver) => {
              const isQuarantined =
                ver.scanStatus === "infected" || ver.scanStatus === "unavailable"
              const canDownload = ver.uploadStatus === "uploaded" && ver.scanStatus === "clean"
              return (
                <div
                  key={ver.id}
                  className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-navy">
                        v{ver.versionNumber}
                      </span>
                      <span className="text-sm font-semibold text-navy">{ver.fileName}</span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${scanBadgeClass(ver.scanStatus)}`}
                      >
                        {ver.scanStatus === "clean" ? (
                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : isQuarantined ? (
                          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : null}
                        {ver.scanStatus}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {ver.mimeType} · {formatBytes(ver.sizeBytes)} · Store: {ver.storageProvider}/
                      {ver.bucket} · {formatDateTime(ver.createdAt)}
                    </p>
                    {ver.scanSummary ? (
                      <p className="text-xs text-navy">{ver.scanSummary}</p>
                    ) : null}
                  </div>

                  {canDownload ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDownload(ver.versionNumber, ver.fileName)}
                      className="inline-flex h-11 shrink-0 items-center gap-2 rounded-lg border border-border bg-surface px-4 text-sm font-semibold text-navy hover:bg-white disabled:opacity-60"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      Download
                    </button>
                  ) : (
                    <span className="inline-flex h-11 shrink-0 items-center rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-900">
                      {isQuarantined ? "Quarantined — blocked" : "Scan pending"}
                    </span>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      </div>

      <aside aria-label="Document actions" className="space-y-6">
        <form
          onSubmit={handleUploadVersion}
          className="space-y-4 rounded-xl border border-border bg-white p-5"
        >
          <h3 className="text-base font-bold text-navy">Upload replacement version</h3>
          <p className="text-xs text-muted-foreground">
            Adds version v{doc.currentVersionNumber + 1} while preserving existing version storage
            metadata.
          </p>
          <label className="block text-sm font-semibold text-navy">
            Replacement file
            <input
              type="file"
              required
              accept=".pdf,.png,.jpg,.jpeg,.csv,application/pdf,image/png,image/jpeg,text/csv"
              onChange={(e) => setReplacementFile(e.target.files?.[0] ?? null)}
              className="mt-1.5 block w-full rounded-lg border border-border bg-surface p-2 text-xs text-navy"
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-navy px-4 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            Upload new version
          </button>
        </form>

        {canReview ? (
          <form
            onSubmit={handleReview}
            className="space-y-4 rounded-xl border border-border bg-white p-5"
          >
            <h3 className="text-base font-bold text-navy">Operations document review</h3>
            {!canApproveCurrentVersion ? (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                Current version must complete upload and pass malware scanning before it can be
                approved.
              </p>
            ) : null}
            <label className="block text-sm font-semibold text-navy">
              Decision
              <select
                value={reviewStatus}
                onChange={(e) => setReviewStatus(e.target.value as DocumentReviewStatus)}
                className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-navy"
              >
                <option value="approved" disabled={!canApproveCurrentVersion}>
                  Approved
                </option>
                <option value="changes_requested">Changes requested</option>
              </select>
            </label>
            <label className="block text-sm font-semibold text-navy">
              Review note
              <textarea
                rows={3}
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="Explain compliance approval or requested corrections"
                className="mt-1.5 w-full rounded-lg border border-border bg-surface p-3 text-sm font-normal text-navy"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
            >
              Record review decision
            </button>
          </form>
        ) : null}
      </aside>
    </div>
  )
}
