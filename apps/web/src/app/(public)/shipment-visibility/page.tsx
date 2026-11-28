import { ArrowRight, Calendar, MapPin, Package } from "lucide-react"
import Link from "next/link"

import { PublicCtaBanner } from "@/components/public-sections"

export default function ShipmentVisibilityPage() {
  return (
    <>
      <section className="mx-auto grid max-w-[1240px] items-center gap-10 px-6 py-14 md:grid-cols-2 lg:px-14">
        <div>
          <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
            Shipment visibility
          </span>
          <h1 className="mt-2 text-4xl font-bold tracking-tight text-navy sm:text-5xl">
            A clearer journey. A better next step.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted-foreground">
            Bring routes, party permissions, and handoff milestones together so your team spends
            less time chasing fragmented status updates.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link
              href="/login"
              className="inline-flex min-h-12 items-center gap-2 rounded-md bg-orange px-6 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover"
            >
              <span>Sign in to workspace</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
            <Link
              href="/contact"
              className="inline-flex min-h-12 items-center gap-2 rounded-md bg-navy px-6 py-3 text-sm font-bold text-white"
            >
              <span>Ask about visibility</span>
            </Link>
          </div>
        </div>
        <img
          src="/assets/generated/visibility.png"
          alt="Logistics coordinator checking cargo milestones on a tablet"
          className="h-80 w-full rounded-xl border border-border object-cover md:h-96"
        />
      </section>

      <section className="bg-surface py-16">
        <div className="mx-auto grid max-w-[1240px] gap-6 px-6 md:grid-cols-3 lg:px-14">
          {[
            {
              icon: MapPin,
              title: "Your route, together",
              body: "Origin, destination, and transport mode give every milestone clear operational context.",
            },
            {
              icon: Calendar,
              title: "Milestones you can follow",
              body: "Track progress across collection, origin inspection, departure, arrival, and proof of delivery.",
            },
            {
              icon: Package,
              title: "Role-scoped party access",
              body: "Senders, recipients, payers, and operations staff see only the shipment and billing details permitted for their role.",
            },
          ].map((item) => {
            const Icon = item.icon
            return (
              <article key={item.title} className="rounded-xl border border-border bg-white p-6">
                <Icon className="size-6 text-orange-text" aria-hidden="true" />
                <h2 className="mt-4 text-lg font-bold text-navy">{item.title}</h2>
                <p className="mt-2 text-sm text-muted-foreground">{item.body}</p>
              </article>
            )
          })}
        </div>
      </section>

      <PublicCtaBanner />
    </>
  )
}
