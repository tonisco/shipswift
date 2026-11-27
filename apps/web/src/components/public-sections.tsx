import { ArrowRight, Check, Globe, Headset, Package } from "lucide-react"
import Link from "next/link"

import type { GuideArticle, LegalPageConfig, ServiceLandingConfig } from "@/lib/public-content"

export function PublicCtaBanner({
  title = "Your next move starts here.",
  text = "Build a shipping workflow around your business with ShipSwift.",
}: {
  readonly title?: string
  readonly text?: string
}) {
  return (
    <section className="mx-auto my-16 max-w-[1240px] px-6 lg:px-14">
      <div className="relative overflow-hidden rounded-xl bg-navy px-8 py-12 text-white md:flex md:items-center md:justify-between md:px-14">
        <div>
          <h2 className="text-3xl font-bold tracking-tight md:text-4xl">{title}</h2>
          <p className="mt-3 max-w-md text-sm text-slate-300">{text}</p>
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-4 md:mt-0">
          <Link
            href="/signup"
            className="inline-flex min-h-12 items-center gap-3 rounded-md bg-orange px-6 py-3 text-sm font-bold text-navy-deep transition-colors hover:bg-orange-hover"
          >
            <span>Create workspace account</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
          <Link
            href="/contact"
            className="inline-flex min-h-12 items-center gap-2 text-sm font-semibold text-white hover:underline"
          >
            <span>Talk to our team</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  )
}

export function ServiceLandingView({ config }: { readonly config: ServiceLandingConfig }) {
  return (
    <>
      <nav
        aria-label="Breadcrumb"
        className="mx-auto max-w-[1240px] px-6 pt-8 text-xs text-muted-foreground lg:px-14"
      >
        <Link href="/" className="hover:underline">
          Home
        </Link>
        <span className="mx-2">/</span>
        <Link href="/services" className="hover:underline">
          Services
        </Link>
        <span className="mx-2">/</span>
        <span aria-current="page" className="text-ink font-semibold">
          {config.name}
        </span>
      </nav>

      <section className="mx-auto grid max-w-[1240px] items-center gap-10 px-6 py-12 md:grid-cols-2 lg:px-14">
        <div>
          <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
            {config.name}
          </span>
          <h1 className="mt-2 text-4xl font-bold tracking-tight text-navy md:text-5xl">
            {config.heading}
          </h1>
          <p className="mt-4 max-w-lg text-base leading-relaxed text-muted-foreground">
            {config.description}
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link
              href={`/contact?service=${encodeURIComponent(config.name)}`}
              className="inline-flex min-h-12 items-center gap-3 rounded-md bg-orange px-6 py-3 text-sm font-bold text-navy-deep transition-colors hover:bg-orange-hover"
            >
              <span>Talk to {config.name.toLowerCase()} team</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
            <Link
              href="/signup"
              className="inline-flex min-h-12 items-center gap-2 rounded-md bg-navy px-6 py-3 text-sm font-bold text-white transition-colors hover:bg-[#193b55]"
            >
              <span>Open account</span>
            </Link>
          </div>
        </div>
        <div className="overflow-hidden rounded-xl border border-border">
          <img src={config.image} alt={config.alt} className="h-80 w-full object-cover md:h-96" />
        </div>
      </section>

      <div className="mx-auto grid max-w-[1240px] gap-4 px-6 sm:grid-cols-3 lg:px-14">
        {[Package, Globe, Headset].map((Icon, index) => (
          <div
            key={config.features[index]}
            className="flex items-center gap-3 rounded-lg border border-border bg-white p-4 text-sm font-semibold text-navy"
          >
            <Icon className="size-5 shrink-0 text-orange-text" aria-hidden="true" />
            <span>{config.features[index]}</span>
          </div>
        ))}
      </div>

      <section className="mx-auto grid max-w-[1240px] gap-10 px-6 py-16 md:grid-cols-2 lg:px-14">
        <h2 className="text-3xl font-bold tracking-tight text-navy">{config.subhead}</h2>
        <div>
          <p className="text-base leading-relaxed text-muted-foreground">{config.body}</p>
          <ul className="mt-6 space-y-3">
            {config.checklist.map((item) => (
              <li key={item} className="text-ink flex items-start gap-3 text-sm">
                <span className="bg-surface mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-navy">
                  <Check className="size-3.5" aria-hidden="true" />
                </span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <PublicCtaBanner />
    </>
  )
}

export function GuideArticleView({ guide }: { readonly guide: GuideArticle }) {
  return (
    <>
      <nav
        aria-label="Breadcrumb"
        className="mx-auto max-w-[1240px] px-6 pt-8 text-xs text-muted-foreground lg:px-14"
      >
        <Link href="/" className="hover:underline">
          Home
        </Link>
        <span className="mx-2">/</span>
        <Link href="/resources" className="hover:underline">
          Resources
        </Link>
        <span className="mx-2">/</span>
        <span aria-current="page" className="text-ink font-semibold">
          {guide.category}
        </span>
      </nav>

      <article className="mx-auto max-w-4xl px-6 py-10 lg:px-8">
        <div className="flex items-center gap-4 text-xs font-semibold text-muted-foreground">
          <span className="text-orange-text">{guide.category}</span>
          <span>{guide.time}</span>
        </div>
        <h1 className="mt-3 text-4xl font-bold tracking-tight text-navy">{guide.title}</h1>
        <p className="mt-4 text-lg leading-relaxed text-muted-foreground">{guide.intro}</p>

        <div className="mt-8 overflow-hidden rounded-xl border border-border">
          <img src={guide.image} alt={guide.alt} className="h-80 w-full object-cover" />
        </div>

        <div className="mt-10 space-y-8">
          {guide.sections.map((section) => (
            <section key={section.heading}>
              <h2 className="text-2xl font-bold tracking-tight text-navy">{section.heading}</h2>
              <p className="mt-3 text-base leading-relaxed text-muted-foreground">{section.body}</p>
            </section>
          ))}
        </div>

        <div className="bg-surface mt-10 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border p-6">
          <div>
            <h3 className="text-lg font-bold text-navy">Ready to discuss your shipment?</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Send your route details to our operations team or open your company workspace.
            </p>
          </div>
          <Link
            href="/contact"
            className="inline-flex min-h-11 items-center gap-2 rounded-md bg-orange px-5 py-2.5 text-sm font-bold text-navy-deep hover:bg-orange-hover"
          >
            <span>Contact ShipSwift</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
      </article>
    </>
  )
}

export function LegalPageView({ page }: { readonly page: LegalPageConfig }) {
  return (
    <div className="mx-auto max-w-[1240px] px-6 py-12 lg:px-14">
      <div className="border-b border-border pb-8">
        <span className="text-xs font-bold tracking-wider text-orange-text uppercase">
          {page.updatedLabel}
        </span>
        <h1 className="mt-2 text-4xl font-bold tracking-tight text-navy">{page.title}</h1>
        <p className="mt-3 max-w-2xl text-base text-muted-foreground">{page.intro}</p>
      </div>

      <div className="mt-10 grid gap-10 md:grid-cols-[220px_1fr]">
        <nav aria-label="Legal sections" className="flex flex-col gap-2 text-sm font-semibold">
          <Link
            href="/privacy"
            className={`rounded-md px-3 py-2 ${page.slug === "privacy" ? "bg-surface text-navy" : "hover:text-ink text-muted-foreground"}`}
          >
            Privacy policy
          </Link>
          <Link
            href="/terms"
            className={`rounded-md px-3 py-2 ${page.slug === "terms" ? "bg-surface text-navy" : "hover:text-ink text-muted-foreground"}`}
          >
            Terms of use
          </Link>
          <Link
            href="/cookies"
            className={`rounded-md px-3 py-2 ${page.slug === "cookies" ? "bg-surface text-navy" : "hover:text-ink text-muted-foreground"}`}
          >
            Cookies & storage
          </Link>
          <Link
            href="/contact#account-deletion"
            className="rounded-md px-3 py-2 text-orange-text hover:underline"
          >
            Request account deletion
          </Link>
        </nav>

        <div className="space-y-8">
          {page.sections.map((section, index) => (
            <section key={section.heading}>
              <h2 className="text-xl font-bold text-navy">
                {index + 1}. {section.heading}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{section.body}</p>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
