import { ArrowRight, ShieldCheck, Smartphone } from "lucide-react"
import Link from "next/link"

import { PublicCtaBanner } from "@/components/public-sections"

export default function MobileAppPage() {
  return (
    <>
      <section className="mx-auto grid max-w-[1240px] items-center gap-12 px-6 py-14 md:grid-cols-2 lg:px-14">
        <div>
          <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
            ShipSwift Mobile · Expo Pilot
          </span>
          <h1 className="mt-3 text-4xl font-bold tracking-tight text-navy sm:text-5xl">
            Your shipping workspace. In your pocket.
          </h1>
          <p className="mt-4 max-w-lg text-base leading-relaxed text-muted-foreground">
            The ShipSwift iOS and Android Expo companion connects to your shared account with secure
            token persistence, authenticator two-factor checks, and company onboarding.
          </p>

          <div className="mt-7 grid gap-3 sm:grid-cols-2">
            <div className="bg-surface flex items-center gap-3 rounded-lg border border-border p-4">
              <Smartphone className="size-5 text-navy" aria-hidden="true" />
              <div>
                <div className="text-[11px] font-semibold text-muted-foreground">iOS app</div>
                <div className="text-xs font-bold text-navy">
                  Internal pilot · Store release planned
                </div>
              </div>
            </div>
            <div className="bg-surface flex items-center gap-3 rounded-lg border border-border p-4">
              <ShieldCheck className="size-5 text-navy" aria-hidden="true" />
              <div>
                <div className="text-[11px] font-semibold text-muted-foreground">Android app</div>
                <div className="text-xs font-bold text-navy">
                  Internal pilot · Play release planned
                </div>
              </div>
            </div>
          </div>

          <div className="mt-7 flex flex-wrap gap-4">
            <Link
              href="/signup"
              className="inline-flex min-h-12 items-center gap-2 rounded-md bg-orange px-6 py-3 text-sm font-bold text-navy-deep hover:bg-orange-hover"
            >
              <span>Create shared account</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
            <Link
              href="/login"
              className="inline-flex min-h-12 items-center gap-2 rounded-md bg-navy px-6 py-3 text-sm font-bold text-white"
            >
              <span>Open web workspace</span>
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <img
            src="/assets/app-welcome.png"
            alt="ShipSwift mobile app welcome design"
            className="rounded-xl border border-border shadow-md"
          />
          <img
            src="/assets/app-home.png"
            alt="ShipSwift mobile workspace home design"
            className="mt-6 rounded-xl border border-border shadow-md"
          />
        </div>
      </section>

      <PublicCtaBanner />
    </>
  )
}
