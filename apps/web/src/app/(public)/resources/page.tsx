import { PublicCtaBanner } from "@/components/public-sections"
import { ResourcesLibrary } from "@/components/resources-library"
import { SHIPPING_GUIDES } from "@/lib/public-content"

export default function ResourcesPage() {
  return (
    <>
      <section className="mx-auto max-w-[1240px] px-6 py-12 lg:px-14">
        <div className="max-w-2xl pb-8">
          <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
            Resources
          </span>
          <h1 className="mt-2 text-4xl font-bold tracking-tight text-navy sm:text-5xl">
            A little know-how. A smoother journey.
          </h1>
          <p className="mt-4 text-base text-muted-foreground">
            Practical guides for measuring cargo, comparing freight modes, and preparing documents
            before pickup.
          </p>
        </div>

        <ResourcesLibrary guides={SHIPPING_GUIDES} />
      </section>

      <PublicCtaBanner />
    </>
  )
}
