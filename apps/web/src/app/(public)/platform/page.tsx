import { ArrowRight, Calendar, MapPin, ShieldCheck } from "lucide-react"
import Link from "next/link"

import { PublicCtaBanner } from "@/components/public-sections"

export default function PlatformPage() {
  return (
    <>
      <section className="bg-navy-deep py-16 text-white">
        <div className="mx-auto grid max-w-[1240px] items-center gap-12 px-6 md:grid-cols-2 lg:px-14">
          <div>
            <span className="text-xs font-bold tracking-wider text-orange uppercase">
              ShipSwift Platform
            </span>
            <h1 className="mt-2 text-4xl font-bold tracking-tight sm:text-5xl">
              Every shipment. A clearer picture.
            </h1>
            <p className="mt-4 text-base leading-relaxed text-slate-300">
              One structured workspace connecting your company identity, team permissions, and
              operations communication across web and Expo mobile.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link
                href="/signup"
                className="inline-flex min-h-12 items-center gap-2 rounded-md bg-orange px-6 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover"
              >
                <span>Open your account</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
              <Link
                href="/app"
                className="inline-flex min-h-12 items-center gap-2 rounded-md border border-white/25 px-6 py-3 text-sm font-bold text-white"
              >
                <span>See mobile companion</span>
              </Link>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-white/10 bg-white/5">
            <img
              src="/assets/fulfillment.jpg"
              alt="Organized pallets and freight workspace in a warehouse"
              className="h-80 w-full object-cover"
            />
          </div>
        </div>
      </section>

      <section className="mx-auto grid max-w-[1240px] gap-6 px-6 py-16 md:grid-cols-3 lg:px-14">
        {[
          {
            icon: MapPin,
            title: "Company-scoped tenants",
            body: "Every workspace enforces membership and role permissions on the server so records never leak across organizations.",
          },
          {
            icon: ShieldCheck,
            title: "Verified staff assurance",
            body: "Authenticator TOTP and single-use backup codes protect customer accounts and are mandatory for every staff session.",
          },
          {
            icon: Calendar,
            title: "Audited changes & intake",
            body: "Company changes, team invitations, and public customer inquiries are durably logged and processed with outbox delivery.",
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
      </section>

      <PublicCtaBanner />
    </>
  )
}
