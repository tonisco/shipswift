"use client"

import { zodResolver } from "@hookform/resolvers/zod"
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
import { type FormEvent, useEffect, useRef, useState } from "react"
import { useForm, useWatch } from "react-hook-form"
import { z } from "zod"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { FormSelectField, FormTextareaField, FormTextField } from "@/components/ui/form-field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { DOCUMENT_CATEGORIES, DOCUMENT_REVIEW_STATUSES } from "@/contracts/documents"
import { WebApiError, webApiFetch, webApiFetchPaged } from "@/lib/client-api"
import type { DocumentView } from "@/server/modules/documents/domain/document"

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

const documentFiltersSchema = z.object({
  search: z.string(),
  reviewStatus: z.string(),
  category: z.string(),
})

export function DocumentsDirectoryView({
  portal,
  initialDocuments,
  initialNextCursor = null,
  initialQuery,
  initialStatus,
  initialCategory,
}: {
  readonly portal: "client" | "admin"
  readonly initialDocuments: readonly DocumentView[]
  readonly initialNextCursor?: string | null
  readonly initialQuery?: string
  readonly initialStatus?: string
  readonly initialCategory?: string
}) {
  const router = useRouter()
  const base = `/${portal}`
  const [prevInitialDocuments, setPrevInitialDocuments] = useState(initialDocuments)
  const [documents, setDocuments] = useState(initialDocuments)
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  if (prevInitialDocuments !== initialDocuments) {
    setPrevInitialDocuments(initialDocuments)
    setDocuments(initialDocuments)
    setNextCursor(initialNextCursor)
  }

  const { control, handleSubmit } = useForm<
    z.input<typeof documentFiltersSchema>,
    unknown,
    z.output<typeof documentFiltersSchema>
  >({
    resolver: zodResolver(documentFiltersSchema),
    defaultValues: {
      search: initialQuery ?? "",
      reviewStatus: initialStatus ?? "",
      category: initialCategory ?? "",
    },
  })

  function applyFilters(values: z.output<typeof documentFiltersSchema>) {
    const params = new URLSearchParams()
    if (values.search.trim()) params.set("q", values.search.trim())
    if (values.reviewStatus) params.set("reviewStatus", values.reviewStatus)
    if (values.category) params.set("category", values.category)
    const qs = params.toString()
    router.push(`${base}/documents${qs ? `?${qs}` : ""}`)
  }

  async function handleLoadMore() {
    if (!nextCursor) return
    setLoadingMore(true)
    setLoadError(null)
    try {
      const params = new URLSearchParams()
      if (initialQuery?.trim()) params.set("q", initialQuery.trim())
      if (initialStatus?.trim()) params.set("reviewStatus", initialStatus.trim())
      if (initialCategory?.trim()) params.set("category", initialCategory.trim())
      params.set("cursor", nextCursor)
      params.set("limit", "50")
      const page = await webApiFetchPaged<readonly DocumentView[]>(
        `/documents?${params.toString()}`,
      )
      setDocuments((prev) => [...prev, ...page.data])
      setNextCursor(page.page.nextCursor)
    } catch (err) {
      setLoadError(err instanceof WebApiError ? err.message : "Could not load more documents.")
    } finally {
      setLoadingMore(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-end sm:justify-between">
          <form onSubmit={handleSubmit(applyFilters)} className="grid flex-1 gap-3 sm:grid-cols-4">
            <FormTextField
              control={control}
              name="search"
              label="Search"
              placeholder="Reference, title, company"
              labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
              className="h-11 bg-surface"
            />
            <FormSelectField
              control={control}
              name="reviewStatus"
              label="Review status"
              labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
              className="h-11 bg-surface"
              options={[
                { value: "", label: "All review statuses" },
                ...DOCUMENT_REVIEW_STATUSES.map((s) => ({
                  value: s,
                  label: s.replace(/_/g, " "),
                })),
              ]}
            />
            <FormSelectField
              control={control}
              name="category"
              label="Category"
              labelClassName="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
              className="h-11 bg-surface"
              options={[
                { value: "", label: "All categories" },
                ...DOCUMENT_CATEGORIES.map((c) => ({
                  value: c,
                  label: c.replace(/_/g, " "),
                })),
              ]}
            />
            <div className="flex items-end">
              <Button
                type="submit"
                variant="outline"
                className="h-11 w-full bg-white text-sm font-semibold text-navy hover:bg-surface"
              >
                Filter
              </Button>
            </div>
          </form>

          <Link
            href={`${base}/documents/upload`}
            className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-navy-deep hover:opacity-95"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            Upload document
          </Link>
        </CardContent>
      </Card>

      {loadError ? (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{loadError}</span>
        </div>
      ) : null}

      {documents.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="p-8 text-center">
            <FileText className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
            <h2 className="mt-3 text-base font-bold text-navy">No documents match this view</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Upload cargo invoices, packing lists, transport papers, delivery notes, or claim
              evidence to scan and store them privately.
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="divide-y divide-border">
            {documents.map((doc) => {
              const latest =
                doc.versions.find((v) => v.versionNumber === doc.currentVersionNumber) ??
                doc.versions[doc.versions.length - 1]
              return (
                <div
                  key={doc.id}
                  className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-muted-foreground">
                        {doc.reference}
                      </span>
                      <Badge
                        variant="outline"
                        className={`text-xs font-semibold capitalize ${reviewBadgeClass(doc.reviewStatus)}`}
                      >
                        {doc.reviewStatus.replace(/_/g, " ")}
                      </Badge>
                      {latest ? (
                        <Badge
                          variant="outline"
                          className={`text-xs font-semibold capitalize ${scanBadgeClass(latest.scanStatus)}`}
                        >
                          Scan: {latest.scanStatus}
                        </Badge>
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
          {nextCursor ? (
            <div className="border-t border-border p-4">
              <Button
                type="button"
                variant="outline"
                disabled={loadingMore}
                onClick={handleLoadMore}
                className="h-10 px-4 text-xs font-semibold text-navy"
              >
                {loadingMore ? "Loading..." : "Load more"}
              </Button>
            </div>
          ) : null}
        </Card>
      )}
    </div>
  )
}

const documentUploadFormSchema = z.object({
  companyId: z.string(),
  shipmentId: z.string(),
  title: z.string().trim().min(2, "Enter a document title.").max(200),
  category: z.enum(DOCUMENT_CATEGORIES),
})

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
  const idempotencyRef = useRef<{ fingerprint: string; key: string } | null>(null)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [uploadedDoc, setUploadedDoc] = useState<DocumentView | null>(null)

  const {
    control,
    handleSubmit,
    getValues,
    setValue,
    formState: { isSubmitting },
  } = useForm<
    z.input<typeof documentUploadFormSchema>,
    unknown,
    z.output<typeof documentUploadFormSchema>
  >({
    resolver: zodResolver(documentUploadFormSchema),
    defaultValues: {
      companyId: defaultCompanyId ?? companies[0]?.id ?? "",
      shipmentId: defaultShipmentId ?? "",
      title: "",
      category: "cargo_document",
    },
  })

  const watchedCompanyId = useWatch({ control, name: "companyId" }) ?? ""
  const prevCompanyRef = useRef(watchedCompanyId)

  useEffect(() => {
    if (prevCompanyRef.current !== watchedCompanyId) {
      prevCompanyRef.current = watchedCompanyId
      setValue("shipmentId", "")
    }
  }, [watchedCompanyId, setValue])

  const filteredShipments = watchedCompanyId
    ? shipments.filter((s) => s.companyId === watchedCompanyId)
    : shipments

  async function onSubmit(values: z.output<typeof documentUploadFormSchema>) {
    setError(null)
    if (!selectedFile) {
      setError("Choose a PDF, PNG, JPEG, or CSV file to upload.")
      return
    }
    const fingerprint = JSON.stringify({
      companyId: values.companyId || "",
      shipmentId: values.shipmentId || "",
      title: values.title.trim() || selectedFile.name,
      category: values.category,
      fileName: selectedFile.name,
      sizeBytes: selectedFile.size,
    })
    if (!idempotencyRef.current || idempotencyRef.current.fingerprint !== fingerprint) {
      idempotencyRef.current = { fingerprint, key: generateIdempotencyKey("doc-up") }
    }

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
        headers: { "Idempotency-Key": idempotencyRef.current.key },
        body: JSON.stringify({
          ...(values.companyId ? { companyId: values.companyId } : {}),
          ...(values.shipmentId ? { shipmentId: values.shipmentId } : {}),
          ...(defaultBookingId ? { bookingId: defaultBookingId } : {}),
          ...(defaultInvoiceId ? { invoiceId: defaultInvoiceId } : {}),
          ...(defaultClaimId ? { claimId: defaultClaimId } : {}),
          ...(defaultTicketId ? { ticketId: defaultTicketId } : {}),
          title: values.title.trim() || selectedFile.name,
          category: values.category,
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
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
      <Card>
        <CardContent className="p-6">
          <form
            onSubmit={(event) => void handleSubmit(onSubmit)(event)}
            className="flex flex-col gap-5"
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
              <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4">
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
                <div>
                  <Link
                    href={`${base}/documents/${uploadedDoc.id}`}
                    className="inline-flex h-10 items-center rounded-lg bg-navy px-4 text-xs font-semibold text-white"
                  >
                    View document details
                  </Link>
                </div>
              </div>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <FormSelectField
                control={control}
                name="companyId"
                label="Company"
                labelClassName="text-sm font-semibold text-navy"
                className="h-11 bg-surface"
                options={companies.map((c) => ({ value: c.id, label: c.name }))}
              />
              <FormSelectField
                control={control}
                name="shipmentId"
                label="Linked shipment (optional)"
                labelClassName="text-sm font-semibold text-navy"
                className="h-11 bg-surface"
                options={[
                  { value: "", label: "Company-level or linked record only" },
                  ...filteredShipments.map((s) => ({ value: s.id, label: s.reference })),
                ]}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <FormTextField
                control={control}
                name="title"
                label="Document title"
                required
                placeholder="Commercial invoice or packing list"
                labelClassName="text-sm font-semibold text-navy"
                className="h-11 bg-surface"
              />
              <FormSelectField
                control={control}
                name="category"
                label="Category"
                labelClassName="text-sm font-semibold text-navy"
                className="h-11 bg-surface"
                options={DOCUMENT_CATEGORIES.map((c) => ({
                  value: c,
                  label: c.replace(/_/g, " "),
                }))}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="doc-upload-file" className="text-sm font-semibold text-navy">
                Document file (PDF, PNG, JPEG, or CSV up to 10 MB)
              </Label>
              <Input
                id="doc-upload-file"
                type="file"
                required
                accept=".pdf,.png,.jpg,.jpeg,.csv,application/pdf,image/png,image/jpeg,text/csv"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null
                  setSelectedFile(file)
                  if (file && !getValues("title").trim()) {
                    setValue("title", file.name.replace(/\.[^.]+$/, ""))
                  }
                }}
                className="h-auto bg-surface p-2.5 text-sm font-normal text-navy"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="submit"
                disabled={isSubmitting}
                className="h-11 gap-2 px-5 text-sm font-semibold text-navy-deep"
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                {isSubmitting ? "Uploading & scanning..." : "Upload and scan"}
              </Button>
              <Link
                href={`${base}/documents`}
                className="inline-flex h-11 items-center rounded-lg border border-border bg-white px-4 text-sm font-semibold text-navy"
              >
                Back to documents
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card aria-label="Document upload security rules" className="h-fit">
        <CardContent className="flex flex-col gap-4 p-5">
          <h3 className="text-sm font-bold tracking-wide text-navy uppercase">Security policy</h3>
          <ul className="flex flex-col gap-2.5 text-sm text-muted-foreground">
            <li>Allowed types: PDF, PNG, JPEG, and CSV (max 10 MB).</li>
            <li>
              Every upload undergoes magic-byte validation and malware scanning before release.
            </li>
            <li>Quarantined or unavailable-scan files cannot be downloaded.</li>
            <li>
              New versions keep the exact storage provider location of earlier versions intact.
            </li>
          </ul>
        </CardContent>
      </Card>
    </div>
  )
}

const documentReviewFormSchema = z.object({
  reviewStatus: z.enum(["approved", "changes_requested"]),
  reviewNote: z.string().max(1000).optional(),
})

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

  const reviewForm = useForm<
    z.input<typeof documentReviewFormSchema>,
    unknown,
    z.output<typeof documentReviewFormSchema>
  >({
    resolver: zodResolver(documentReviewFormSchema),
    defaultValues: {
      reviewStatus:
        canApproveCurrentVersion && doc.reviewStatus !== "changes_requested"
          ? "approved"
          : "changes_requested",
      reviewNote: doc.reviewNote ?? "",
    },
  })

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

  async function handleReview(values: z.output<typeof documentReviewFormSchema>) {
    setError(null)
    setMessage(null)
    setBusy(true)
    try {
      const updated = await webApiFetch<DocumentView>(`/documents/${doc.id}/review`, {
        method: "POST",
        body: JSON.stringify({
          reviewStatus:
            values.reviewStatus === "changes_requested" ? "changes_requested" : "approved",
          reviewNote: values.reviewNote?.trim() || null,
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
      <div className="flex flex-col gap-6">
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

        <Card>
          <CardContent className="p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-mono text-xs font-semibold text-muted-foreground">
                  {doc.reference}
                </p>
                <h2 className="mt-1 text-xl font-bold text-navy">{doc.title}</h2>
              </div>
              <Badge
                variant="outline"
                className={`px-3 py-1 text-xs font-semibold capitalize ${reviewBadgeClass(doc.reviewStatus)}`}
              >
                {doc.reviewStatus.replace(/_/g, " ")}
              </Badge>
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
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-6">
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
                    <div className="flex flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-navy">
                          v{ver.versionNumber}
                        </span>
                        <span className="text-sm font-semibold text-navy">{ver.fileName}</span>
                        <Badge
                          variant="outline"
                          className={`gap-1 text-xs font-semibold capitalize ${scanBadgeClass(ver.scanStatus)}`}
                        >
                          {ver.scanStatus === "clean" ? (
                            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : isQuarantined ? (
                            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : null}
                          {ver.scanStatus}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {ver.mimeType} · {formatBytes(ver.sizeBytes)} · Store: {ver.storageProvider}
                        /{ver.bucket} · {formatDateTime(ver.createdAt)}
                      </p>
                      {ver.scanSummary ? (
                        <p className="text-xs text-navy">{ver.scanSummary}</p>
                      ) : null}
                    </div>

                    {canDownload ? (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={() => handleDownload(ver.versionNumber, ver.fileName)}
                        className="h-11 shrink-0 gap-2 bg-surface px-4 text-sm font-semibold text-navy hover:bg-white"
                      >
                        <Download className="h-4 w-4" aria-hidden="true" />
                        Download
                      </Button>
                    ) : (
                      <span className="inline-flex h-11 shrink-0 items-center rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-900">
                        {isQuarantined ? "Quarantined — blocked" : "Scan pending"}
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      </div>

      <aside aria-label="Document actions" className="flex flex-col gap-6">
        <Card>
          <CardContent className="p-5">
            <form onSubmit={handleUploadVersion} className="flex flex-col gap-4">
              <h3 className="text-base font-bold text-navy">Upload replacement version</h3>
              <p className="text-xs text-muted-foreground">
                Adds version v{doc.currentVersionNumber + 1} while preserving existing version
                storage metadata.
              </p>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="doc-replacement-file" className="text-sm font-semibold text-navy">
                  Replacement file
                </Label>
                <Input
                  id="doc-replacement-file"
                  type="file"
                  required
                  accept=".pdf,.png,.jpg,.jpeg,.csv,application/pdf,image/png,image/jpeg,text/csv"
                  onChange={(e) => setReplacementFile(e.target.files?.[0] ?? null)}
                  className="h-auto bg-surface p-2 text-xs text-navy"
                />
              </div>
              <Button
                type="submit"
                variant="navy"
                disabled={busy}
                className="h-11 w-full gap-2 text-sm font-semibold"
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                Upload new version
              </Button>
            </form>
          </CardContent>
        </Card>

        {canReview ? (
          <Card>
            <CardContent className="p-5">
              <form
                onSubmit={reviewForm.handleSubmit(handleReview)}
                className="flex flex-col gap-4"
              >
                <h3 className="text-base font-bold text-navy">Operations document review</h3>
                {!canApproveCurrentVersion ? (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                    Current version must complete upload and pass malware scanning before it can be
                    approved.
                  </p>
                ) : null}
                <FormSelectField
                  control={reviewForm.control}
                  name="reviewStatus"
                  label="Decision"
                  labelClassName="text-sm font-semibold text-navy"
                  className="h-11 bg-surface"
                >
                  <option value="approved" disabled={!canApproveCurrentVersion}>
                    Approved
                  </option>
                  <option value="changes_requested">Changes requested</option>
                </FormSelectField>
                <FormTextareaField
                  control={reviewForm.control}
                  name="reviewNote"
                  rows={3}
                  label="Review note"
                  placeholder="Explain compliance approval or requested corrections"
                  labelClassName="text-sm font-semibold text-navy"
                  className="bg-surface"
                />
                <Button
                  type="submit"
                  disabled={busy || reviewForm.formState.isSubmitting}
                  className="h-11 w-full text-sm font-semibold text-navy-deep"
                >
                  Record review decision
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : null}
      </aside>
    </div>
  )
}
