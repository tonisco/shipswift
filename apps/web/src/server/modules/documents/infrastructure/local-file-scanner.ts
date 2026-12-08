import type { FileScanner } from "../application/ports"
import { inspectDocumentBytes } from "../domain/document"

export class LocalFileScanner implements FileScanner {
  readonly provider = "local-byte-scanner"

  async scanObject(input: {
    readonly bytes: Uint8Array
    readonly fileName: string
    readonly mimeType: string
    readonly sizeBytes: number
  }): Promise<{ readonly status: "clean" | "infected" | "unavailable"; readonly summary: string }> {
    return inspectDocumentBytes({
      bytes: input.bytes,
      declaredMimeType: input.mimeType,
    })
  }
}

export class HttpFileScanner implements FileScanner {
  readonly provider = "http-malware-scanner"
  private readonly endpointUrl: string
  private readonly bearerToken?: string

  constructor(config: { readonly endpointUrl: string; readonly bearerToken?: string }) {
    this.endpointUrl = config.endpointUrl
    this.bearerToken = config.bearerToken
  }

  async scanObject(input: {
    readonly bytes: Uint8Array
    readonly fileName: string
    readonly mimeType: string
    readonly sizeBytes: number
  }): Promise<{ readonly status: "clean" | "infected" | "unavailable"; readonly summary: string }> {
    const basic = inspectDocumentBytes({
      bytes: input.bytes,
      declaredMimeType: input.mimeType,
    })
    if (basic.status === "infected") {
      return basic
    }

    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" }
      if (this.bearerToken) {
        headers.Authorization = `Bearer ${this.bearerToken}`
      }
      const res = await fetch(this.endpointUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({
          fileName: input.fileName,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          contentBase64: Buffer.from(input.bytes).toString("base64"),
        }),
        signal: AbortSignal.timeout(10_000),
      })
      if (!res.ok) {
        return {
          status: "unavailable",
          summary: `External scanner returned HTTP ${res.status}; document retained in quarantine.`,
        }
      }
      const body = (await res.json()) as { status?: string; summary?: string }
      if (body.status === "clean" || body.status === "infected" || body.status === "unavailable") {
        return {
          status: body.status,
          summary:
            typeof body.summary === "string" && body.summary.trim().length > 0
              ? body.summary.trim()
              : `External malware scan result: ${body.status}.`,
        }
      }
      return {
        status: "unavailable",
        summary: "Invalid external scanner response; document retained in quarantine.",
      }
    } catch {
      return {
        status: "unavailable",
        summary: "External malware scanner unreachable; document retained in quarantine.",
      }
    }
  }
}

export class UnavailableFileScanner implements FileScanner {
  readonly provider = "unavailable-scanner"

  async scanObject(): Promise<{
    readonly status: "clean" | "infected" | "unavailable"
    readonly summary: string
  }> {
    return {
      status: "unavailable",
      summary: "File scanning service unavailable; document retained in quarantine.",
    }
  }
}
