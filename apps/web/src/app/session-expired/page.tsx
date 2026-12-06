import { ArrowRight, Clock } from "lucide-react"
import Link from "next/link"
import { Suspense } from "react"

import { AuthShell } from "@/components/auth-shell"
import { sanitizeNextPath } from "@/server/auth/session"

async function SessionExpiredContent({
  searchParams,
}: {
  readonly searchParams: Promise<{ next?: string | string[] }>
}) {
  const resolved = await searchParams
  const rawNext = Array.isArray(resolved.next) ? resolved.next[0] : resolved.next
  const safeNext = sanitizeNextPath(rawNext, "")
  const loginHref = safeNext ? `/login?next=${encodeURIComponent(safeNext)}` : "/login"

  return (
    <div className="space-y-5">
      <div className="inline-flex size-12 items-center justify-center rounded-xl bg-surface text-navy">
        <Clock className="size-6" aria-hidden="true" />
      </div>
      <div className="flex flex-wrap gap-3">
        <Link
          href={loginHref}
          className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-5 py-2.5 text-xs font-bold text-navy-deep"
        >
          <span>Sign in again</span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
        <Link
          href="/contact"
          className="inline-flex min-h-11 items-center rounded-md border border-border px-4 py-2.5 text-xs font-bold text-ink"
        >
          Get help
        </Link>
      </div>
    </div>
  )
}

export default function SessionExpiredPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ next?: string | string[] }>
}) {
  return (
    <AuthShell
      eyebrow="Session expired"
      title="Let’s get you back in."
      intro="Your authentication session expired or was revoked. Sign in again to restore workspace access."
    >
      <Suspense fallback={<p className="text-xs text-muted-foreground">Loading...</p>}>
        <SessionExpiredContent searchParams={searchParams} />
      </Suspense>
    </AuthShell>
  )
}
