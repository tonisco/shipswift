import { Globe, Headset, Package } from "lucide-react"

import { PublicCtaBanner } from "@/components/public-sections"

export default function AboutPage() {
  return (
    <>
      <section className="mx-auto grid max-w-[1240px] items-center gap-12 px-6 py-14 md:grid-cols-2 lg:px-14">
        <div>
          <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
            About ShipSwift
          </span>
          <h1 className="mt-3 text-4xl font-bold tracking-tight text-navy sm:text-5xl">
            Good shipping. Great possibilities.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted-foreground">
            A clearer way to coordinate cargo, built around the businesses, operations specialists,
            and recipients behind every move.
          </p>
        </div>
        <div className="overflow-hidden rounded-xl border border-border">
          <img
            src="/assets/team.jpg"
            alt="Operations and business team reviewing a shipping plan"
            className="h-80 w-full object-cover"
          />
        </div>
      </section>

      <section className="bg-surface py-16">
        <div className="mx-auto max-w-[1240px] px-6 lg:px-14">
          <h2 className="text-3xl font-bold tracking-tight text-navy">
            A few principles. A better way forward.
          </h2>
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            {[
              {
                icon: Globe,
                title: "See the whole journey",
                body: "Coordinate origin intake, transit legs, and delivery handoffs from one source of truth.",
              },
              {
                icon: Package,
                title: "Make the details clear",
                body: "Keep package counts, weights, commercial details, and company ownership unambiguous.",
              },
              {
                icon: Headset,
                title: "Remember the people",
                body: "Back every milestone with responsive communication between shippers and operations.",
              },
            ].map((item) => {
              const Icon = item.icon
              return (
                <article key={item.title} className="rounded-xl border border-border bg-white p-6">
                  <Icon className="size-6 text-orange-text" aria-hidden="true" />
                  <h3 className="mt-4 text-lg font-bold text-navy">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{item.body}</p>
                </article>
              )
            })}
          </div>
        </div>
      </section>

      <PublicCtaBanner title="Let’s move your next idea forward." />
    </>
  )
}
