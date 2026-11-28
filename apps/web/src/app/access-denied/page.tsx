import { ArrowRight, ShieldAlert } from "lucide-react"
import Link from "next/link"

import { AuthShell } from "@/components/auth-shell"

export default function AccessDeniedPage() {
  return (
    <AuthShell
      eyebrow="Workspace access"
      title="This workspace needs permission."
      intro="Your current account or active company membership does not grant access to the requested resource."
    >
      <div className="space-y-5">
        <div className="bg-surface inline-flex size-12 items-center justify-center rounded-xl text-orange-text">
          <ShieldAlert className="size-6" aria-hidden="true" />
        </div>
        <p className="text-sm text-muted-foreground">
          If you belong to multiple companies, check your active company switcher or contact your
          company administrator to review team permissions.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link
            href="/client/settings"
            className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-5 py-2.5 text-xs font-bold text-navy-deep"
          >
            <span>Open settings</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
          <Link
            href="/login"
            className="text-ink inline-flex min-h-11 items-center rounded-md border border-border px-4 py-2.5 text-xs font-bold"
          >
            Sign in with another account
          </Link>
        </div>
      </div>
    </AuthShell>
  )
}
