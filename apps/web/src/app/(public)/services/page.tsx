import { ArrowRight } from "lucide-react"
import Link from "next/link"

import { PublicCtaBanner } from "@/components/public-sections"
import { SERVICE_LANDINGS } from "@/lib/public-content"

export default function ServicesPage() {
  const services = Object.values(SERVICE_LANDINGS)

  return (
    <>
      <section className="bg-navy-deep py-16 text-white">
        <div className="mx-auto max-w-[1240px] px-6 lg:px-14">
          <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
            However it moves. Make it your move.
          </h1>
          <p className="mt-4 max-w-xl text-base text-slate-300">
            Ocean, air, and road shipping solutions designed around your cargo dimensions, route,
            and target arrival window.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-[1240px] space-y-12 px-6 py-16 lg:px-14">
        {services.map((service) => (
          <div
            key={service.slug}
            className="grid items-center gap-8 rounded-xl border border-border bg-white p-6 md:grid-cols-2 md:p-8"
          >
            <img
              src={service.image}
              alt={service.alt}
              className="h-64 w-full rounded-lg object-cover"
            />
            <div>
              <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
                {service.name}
              </span>
              <h2 className="mt-2 text-2xl font-bold text-navy">{service.heading}</h2>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                {service.description}
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <Link
                  href={`/${service.slug}`}
                  className="inline-flex min-h-11 items-center gap-2 rounded-md bg-navy px-5 py-2.5 text-xs font-bold text-white"
                >
                  <span>Explore {service.name.toLowerCase()}</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
                <Link
                  href={`/contact?service=${encodeURIComponent(service.name)}`}
                  className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border px-5 py-2.5 text-xs font-bold text-ink hover:bg-surface"
                >
                  <span>Discuss a route</span>
                </Link>
              </div>
            </div>
          </div>
        ))}
      </section>

      <PublicCtaBanner />
    </>
  )
}
