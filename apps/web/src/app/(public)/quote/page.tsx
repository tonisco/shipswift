import { Suspense } from "react"

import { PublicQuoteWizard } from "@/components/public-quote-wizard"

export default function PublicQuotePage() {
  return (
    <section className="mx-auto grid max-w-[1240px] gap-12 px-6 py-12 lg:grid-cols-[0.9fr_1.25fr] lg:px-14">
      <div className="space-y-6">
        <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
          Freight quote wizard
        </span>
        <h1 className="text-4xl font-bold tracking-tight text-navy sm:text-5xl">
          Plan a route and lock in clear pricing.
        </h1>
        <p className="text-base leading-relaxed text-muted-foreground">
          Share your shipping lane, cargo dimensions, and timeline. Operations reviews every
          request, issues transparent line-item pricing, and turns accepted offers directly into a
          booking request.
        </p>

        <div className="bg-surface space-y-3 rounded-xl border border-border p-5 text-sm">
          <div className="font-bold text-navy">How quoting works</div>
          <ul className="space-y-2 text-xs leading-relaxed text-muted-foreground">
            <li>1. Submit your lane & cargo snapshot without creating an account first.</li>
            <li>2. Sign up or verify your work email to claim the quote into your workspace.</li>
            <li>3. Review issued quote versions with expiry dates and accept in one click.</li>
          </ul>
        </div>
      </div>

      <Suspense
        fallback={
          <div className="rounded-xl border border-border bg-white p-8 text-sm text-muted-foreground">
            Loading quote wizard...
          </div>
        }
      >
        <PublicQuoteWizard />
      </Suspense>
    </section>
  )
}
