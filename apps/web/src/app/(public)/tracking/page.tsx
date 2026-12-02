import { PublicTrackingLookup } from "@/components/public-tracking-view"

export default function PublicTrackingPage() {
  return (
    <section className="mx-auto max-w-[1040px] space-y-8 px-6 py-12 lg:px-14">
      <div className="space-y-4">
        <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
          Shipment visibility
        </span>
        <h1 className="text-4xl font-bold tracking-tight text-navy sm:text-5xl">
          Follow the journey with your shipment reference.
        </h1>
        <p className="max-w-2xl text-base leading-relaxed text-muted-foreground">
          Enter your shipment reference to view live milestone progress, route origin and
          destination, and latest recorded arrival estimates.
        </p>
      </div>

      <PublicTrackingLookup />
    </section>
  )
}
