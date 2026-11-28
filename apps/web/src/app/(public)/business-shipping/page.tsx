import { ArrowRight } from "lucide-react"
import Link from "next/link"

import { PublicCtaBanner } from "@/components/public-sections"

export default function BusinessShippingPage() {
  return (
    <>
      <section className="mx-auto grid max-w-[1240px] items-center gap-10 px-6 py-14 md:grid-cols-2 lg:px-14">
        <div>
          <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
            Business shipping
          </span>
          <h1 className="mt-2 text-4xl font-bold tracking-tight text-navy sm:text-5xl">
            Your next order. Your next market.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted-foreground">
            Built for independent retailers, makers, and growing commercial teams coordinating
            recurring supplier imports and regional distribution.
          </p>
          <div className="mt-7">
            <Link
              href="/signup"
              className="inline-flex min-h-12 items-center gap-2 rounded-md bg-orange px-6 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover"
            >
              <span>Create company workspace</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
        <img
          src="/assets/generated/business.png"
          alt="Small business owner preparing boxed goods for collection"
          className="h-80 w-full rounded-xl border border-border object-cover md:h-96"
        />
      </section>

      <section className="mx-auto max-w-[1240px] px-6 py-12 lg:px-14">
        <div className="grid gap-6 md:grid-cols-3">
          {[
            {
              title: "Independent retail",
              body: "Bring replenishment stock reliably from international suppliers to your storeroom.",
              href: "/ocean-freight",
              cta: "Explore ocean freight",
            },
            {
              title: "Makers & manufacturers",
              body: "Coordinate scheduled road collections between workshops, packers, and distribution hubs.",
              href: "/road-freight",
              cta: "Explore road freight",
            },
            {
              title: "Growing online brands",
              body: "Prioritize urgent seasonal launches with dependable air cargo planning.",
              href: "/air-freight",
              cta: "Explore air freight",
            },
          ].map((card) => (
            <article key={card.title} className="rounded-xl border border-border bg-white p-6">
              <h2 className="text-xl font-bold text-navy">{card.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{card.body}</p>
              <Link
                href={card.href}
                className="mt-4 inline-flex items-center gap-2 text-xs font-bold text-orange-text hover:underline"
              >
                <span>{card.cta}</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </article>
          ))}
        </div>
      </section>

      <PublicCtaBanner title="Good things are going places." />
    </>
  )
}
