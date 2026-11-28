import { ArrowRight, Clock } from "lucide-react"
import Link from "next/link"

import { AuthShell } from "@/components/auth-shell"

export default function SessionExpiredPage() {
  return (
    <AuthShell
      eyebrow="Session expired"
      title="Let’s get you back in."
      intro="Your authentication session expired or was revoked. Sign in again to restore workspace access."
    >
      <div className="space-y-5">
        <div className="bg-surface inline-flex size-12 items-center justify-center rounded-xl text-navy">
          <Clock className="size-6" aria-hidden="true" />
        </div>
        <div className="flex flex-wrap gap-3">
          <Link
            href="/login"
            className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-5 py-2.5 text-xs font-bold text-navy-deep"
          >
            <span>Sign in again</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
          <Link
            href="/contact"
            className="text-ink inline-flex min-h-11 items-center rounded-md border border-border px-4 py-2.5 text-xs font-bold"
          >
            Get help
          </Link>
        </div>
      </div>
    </AuthShell>
  )
}
