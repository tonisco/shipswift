import { ArrowLeft, ArrowRight } from "lucide-react"
import Link from "next/link"
import type { ReactNode } from "react"

import { BrandLogo } from "./brand-logo"

export function AuthShell({
  eyebrow,
  title,
  intro,
  withPhoto = false,
  children,
}: {
  readonly eyebrow: string
  readonly title: string
  readonly intro: string
  readonly withPhoto?: boolean
  readonly children: ReactNode
}) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[440px_1fr]">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-navy-deep p-10 text-white lg:flex">
        {withPhoto ? (
          <img
            src="/assets/generated/auth.png"
            alt="Shipping containers and cranes at dusk"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-25"
          />
        ) : null}
        <div className="relative z-10">
          <BrandLogo href="/" tone="light" />
        </div>
        <div className="relative z-10 space-y-4">
          <span className="inline-block text-xs font-bold tracking-widest text-orange uppercase">
            ShipSwift Workspace
          </span>
          <h2 className="text-4xl leading-tight font-bold tracking-tight text-white">
            Every detail.
            <br />A clearer journey.
          </h2>
          <p className="max-w-xs text-sm leading-relaxed text-slate-300">
            Connect your business profile, team permissions, and shipping security in one durable
            workspace.
          </p>
        </div>
        <div className="relative z-10">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-xs font-bold text-slate-200 hover:text-white"
          >
            <span>Back to ShipSwift</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
      </aside>

      <main id="main" className="flex flex-col justify-between bg-white px-6 py-8 sm:px-12">
        <div>
          <Link
            href="/"
            className="hover:text-ink inline-flex items-center gap-2 text-xs font-bold text-muted-foreground lg:hidden"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>Back to website</span>
          </Link>
        </div>

        <div className="mx-auto my-auto w-full max-w-md py-8">
          <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
            {eyebrow}
          </span>
          <h1 className="mt-2 text-3xl font-bold tracking-tight text-navy">{title}</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{intro}</p>
          <div className="mt-6">{children}</div>
        </div>

        <div className="mx-auto flex w-full max-w-md items-center gap-5 border-t border-border pt-5 text-xs text-muted-foreground">
          <Link href="/privacy" className="hover:underline">
            Privacy
          </Link>
          <Link href="/terms" className="hover:underline">
            Terms
          </Link>
          <Link href="/contact" className="hover:underline">
            Help
          </Link>
        </div>
      </main>
    </div>
  )
}
