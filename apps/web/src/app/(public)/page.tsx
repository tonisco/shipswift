import { ArrowRight, Check, Plane, ShieldCheck, Ship, Truck } from "lucide-react"
import Link from "next/link"

import { PublicCtaBanner } from "@/components/public-sections"
import { SHIPPING_GUIDES } from "@/lib/public-content"

const SERVICES = [
  {
    href: "/ocean-freight",
    title: "Ocean freight",
    summary:
      "Full-container and part-container international replenishment built around your lead times.",
    meta: "FCL · LCL · Port-to-port",
    image: "/assets/cargo-ship.jpg",
    alt: "Aerial view of cargo containers at a shipping terminal",
    icon: Ship,
  },
  {
    href: "/air-freight",
    title: "Air freight",
    summary: "Priority and consolidated air movements when delivery timing matters most.",
    meta: "Priority · Airport-to-door",
    image: "/assets/air-freight.jpg",
    alt: "Cargo aircraft above the clouds",
    icon: Plane,
  },
  {
    href: "/road-freight",
    title: "Road freight",
    summary: "Regional distribution, port drayage, and coordinated inland legs between warehouses.",
    meta: "FTL · LTL · Scheduled collection",
    image: "/assets/road-freight.jpg",
    alt: "Freight truck driving along an open highway",
    icon: Truck,
  },
] as const

export default function PublicHomePage() {
  return (
    <>
      <section className="relative overflow-hidden bg-navy-deep text-white">
        <img
          src="/assets/ocean-freight.jpg"
          alt="Container ship sailing through open water"
          className="absolute inset-0 h-full w-full object-cover opacity-35"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-navy-deep via-navy-deep/90 to-navy-deep/35"
        />

        <div className="relative z-10 mx-auto max-w-[1240px] px-6 py-20 md:py-28 lg:px-14">
          <div className="max-w-2xl">
            <h1 className="text-4xl leading-[1.12] font-semibold tracking-tight text-white sm:text-6xl">
              Business shipping with clarity and forward movement.
            </h1>
            <p className="mt-6 max-w-lg text-base leading-relaxed text-slate-200">
              Coordinate ocean, air, and road shipments from a shared customer and operations
              workspace built around real cargo handoffs.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-4">
              <Link
                href="/contact"
                className="inline-flex min-h-12 items-center gap-3 rounded-md bg-orange px-6 py-3 text-sm font-bold text-navy-deep transition-colors hover:bg-orange-hover"
              >
                <span>Talk to our team</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
              <Link
                href="/login"
                className="inline-flex min-h-12 items-center gap-2 rounded-md border border-white/25 bg-white/5 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/10"
              >
                <span>Open workspace</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </div>
            <div className="mt-6 flex items-center gap-2 text-xs text-slate-300">
              <ShieldCheck className="size-4 text-orange" aria-hidden="true" />
              <span>
                Company-scoped permissions · Authenticator 2FA protection · Audited workflows
              </span>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1240px] px-6 py-16 lg:px-14">
        <div className="mb-10 flex flex-wrap items-end justify-between gap-6">
          <div>
            <h2 className="text-3xl font-bold tracking-tight text-navy sm:text-4xl">
              Solutions built around what you move.
            </h2>
          </div>
          <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
            Compare transport options across international ocean, time-critical air, and regional
            inland road freight.
          </p>
        </div>

        <div className="grid gap-6 md:grid-cols-3">
          {SERVICES.map((service) => {
            const Icon = service.icon
            return (
              <Link
                key={service.href}
                href={service.href}
                className="group overflow-hidden rounded-xl border border-border bg-white transition-shadow hover:shadow-md"
              >
                <div className="relative h-52 overflow-hidden">
                  <img
                    src={service.image}
                    alt={service.alt}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                  <span className="absolute bottom-0 left-5 inline-flex size-11 items-center justify-center rounded-t-lg bg-white text-navy">
                    <Icon className="size-5" aria-hidden="true" />
                  </span>
                </div>
                <div className="p-6">
                  <h3 className="text-xl font-bold text-navy">{service.title}</h3>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                    {service.summary}
                  </p>
                  <div className="text-ink mt-4 flex items-center justify-between text-xs font-semibold">
                    <span>{service.meta}</span>
                    <span className="inline-flex size-9 items-center justify-center rounded-full border border-border group-hover:border-orange group-hover:bg-orange group-hover:text-navy-deep">
                      <ArrowRight className="size-4" aria-hidden="true" />
                    </span>
                  </div>
                </div>
              </Link>
            )
          })}
        </div>
      </section>

      <section className="bg-surface py-16">
        <div className="mx-auto grid max-w-[1240px] items-center gap-12 px-6 md:grid-cols-2 lg:px-14">
          <div>
            <h2 className="text-3xl font-bold tracking-tight text-navy sm:text-4xl">
              A human touch at every cargo handoff.
            </h2>
            <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
              Every movement connects people preparing cartons, teams reviewing commercial
              paperwork, and receivers expecting timely arrival. ShipSwift keeps company roles,
              inquiries, and account security unified across web and mobile.
            </p>
            <ul className="text-ink mt-6 space-y-3 text-sm">
              {[
                "Company-scoped customer workspaces with role controls",
                "Verified team invitations and transferrable admin ownership",
                "Operations-staffed inquiry queue with durable delivery tracking",
              ].map((item) => (
                <li key={item} className="flex items-center gap-3">
                  <span className="inline-flex size-6 items-center justify-center rounded-full bg-white text-navy">
                    <Check className="size-3.5 text-orange-text" aria-hidden="true" />
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <Link
              href="/platform"
              className="mt-7 inline-flex items-center gap-2 text-sm font-bold text-navy hover:text-orange-text"
            >
              <span>Explore the ShipSwift platform</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </div>

          <div className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
            <img
              src="/assets/generated/people.png"
              alt="A business owner and logistics specialist reviewing cargo together"
              className="h-80 w-full object-cover"
            />
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1240px] px-6 py-16 lg:px-14">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <h2 className="text-3xl font-bold tracking-tight text-navy">
            Guides for planning your next move.
          </h2>
          <Link
            href="/resources"
            className="inline-flex items-center gap-2 text-sm font-bold text-navy hover:text-orange-text"
          >
            <span>All shipping guides</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
        <div className="grid gap-6 md:grid-cols-3">
          {SHIPPING_GUIDES.map((guide) => (
            <Link
              key={guide.slug}
              href={`/resources/${guide.slug}`}
              className="flex flex-col rounded-xl border border-border bg-white p-6 transition-shadow hover:shadow-md"
            >
              <span className="text-xs font-semibold text-orange-text">{guide.category}</span>
              <h3 className="mt-2 text-lg font-bold text-navy">{guide.title}</h3>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                {guide.description}
              </p>
              <div className="text-ink mt-auto flex items-center justify-between pt-5 text-xs font-bold">
                <span>{guide.time}</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </div>
            </Link>
          ))}
        </div>
      </section>

      <PublicCtaBanner />
    </>
  )
}
