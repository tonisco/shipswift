import { ArrowRight, MapPin } from "lucide-react"
import Link from "next/link"

import { AuthShell } from "@/components/auth-shell"

export default function NotFound() {
  return (
    <AuthShell
      eyebrow="404 / Page not found"
      title="That route isn’t on our map."
      intro="The address you requested does not match an active ShipSwift route or may have moved."
    >
      <div className="space-y-5">
        <div className="bg-surface inline-flex size-12 items-center justify-center rounded-xl text-orange-text">
          <MapPin className="size-6" aria-hidden="true" />
        </div>
        <div className="flex flex-wrap gap-3">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-5 py-2.5 text-xs font-bold text-navy-deep"
          >
            <span>Back to ShipSwift</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
          <Link
            href="/contact"
            className="text-ink inline-flex min-h-11 items-center rounded-md border border-border px-4 py-2.5 text-xs font-bold"
          >
            Contact support
          </Link>
        </div>
      </div>
    </AuthShell>
  )
}
