import { Suspense } from "react"

import { PublicAccountDeletionForm, PublicContactInquiryForm } from "@/components/contact-forms"

export default function ContactPage() {
  return (
    <section className="mx-auto grid max-w-[1240px] gap-12 px-6 py-12 lg:grid-cols-[1fr_1.15fr] lg:px-14">
      <div className="space-y-6">
        <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
          Contact ShipSwift
        </span>
        <h1 className="text-4xl font-bold tracking-tight text-navy sm:text-5xl">
          Tell us where you’re headed.
        </h1>
        <p className="text-base leading-relaxed text-muted-foreground">
          A new lane, a recurring supplier shipment, or an operations question before onboarding.
          Every inquiry is stored durably and routed to ShipSwift operations.
        </p>

        <img
          src="/assets/team.jpg"
          alt="People collaborating on a business shipping plan"
          className="h-64 w-full rounded-xl border border-border object-cover"
        />

        <PublicAccountDeletionForm />
      </div>

      <div className="rounded-xl border border-border bg-white p-6 shadow-sm sm:p-8">
        <h2 className="text-2xl font-bold text-navy">Let’s start a conversation.</h2>
        <p className="mt-2 mb-6 text-sm text-muted-foreground">
          Share a little about your business and what needs to move.
        </p>
        <Suspense
          fallback={<div className="text-sm text-muted-foreground">Loading inquiry form...</div>}
        >
          <PublicContactInquiryForm />
        </Suspense>
      </div>
    </section>
  )
}
