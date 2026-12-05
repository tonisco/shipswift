"use client"

import { ArrowRight, ChevronDown, Globe, LogIn, Menu, X } from "lucide-react"
import Link from "next/link"
import { useState } from "react"

import { BrandLogo } from "./brand-logo"

const SOLUTION_LINKS = [
  { href: "/services", label: "All shipping solutions" },
  { href: "/ocean-freight", label: "Ocean freight" },
  { href: "/air-freight", label: "Air freight" },
  { href: "/road-freight", label: "Road freight" },
  { href: "/shipment-visibility", label: "Shipment visibility" },
  { href: "/business-shipping", label: "Business shipping" },
] as const

export function PublicHeader() {
  const [mobileOpen, setMobileOpen] = useState(false)
  const [solutionsOpen, setSolutionsOpen] = useState(false)

  return (
    <header className="relative z-20 border-b border-border bg-white">
      <div className="bg-navy text-[11px] text-slate-200">
        <div className="mx-auto flex h-9 max-w-[1240px] items-center justify-between px-6 lg:px-14">
          <span>Business shipping workspace · Global freight coordination</span>
          <div className="flex items-center gap-4">
            <Link href="/app" className="hidden transition-colors hover:text-white sm:inline">
              Mobile app
            </Link>
            <span className="hidden h-3 w-px bg-slate-500 sm:inline-block" aria-hidden="true" />
            <span className="inline-flex items-center gap-1.5">
              <Globe className="size-3.5" aria-hidden="true" />
              <span>EN · Global</span>
            </span>
          </div>
        </div>
      </div>

      <div className="mx-auto flex h-20 max-w-[1240px] items-center justify-between gap-6 px-6 lg:px-14">
        <BrandLogo href="/" tone="dark" />

        <nav
          aria-label="Primary"
          className="hidden items-center gap-7 text-sm font-semibold text-ink lg:flex"
        >
          <div className="relative" onMouseLeave={() => setSolutionsOpen(false)}>
            <button
              type="button"
              aria-expanded={solutionsOpen}
              onClick={() => setSolutionsOpen((open) => !open)}
              className="inline-flex items-center gap-1.5 py-2 transition-colors hover:text-orange-text"
            >
              <span>Solutions</span>
              <ChevronDown className="size-4" aria-hidden="true" />
            </button>
            {solutionsOpen ? (
              <div className="absolute top-full left-0 z-30 w-60 rounded-lg border border-border bg-white p-2 shadow-lg">
                {SOLUTION_LINKS.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setSolutionsOpen(false)}
                    className="block rounded-md px-3 py-2.5 text-sm font-medium text-ink transition-colors hover:bg-surface"
                  >
                    {item.label}
                  </Link>
                ))}
              </div>
            ) : null}
          </div>
          <Link href="/platform" className="transition-colors hover:text-orange-text">
            Platform
          </Link>
          <Link href="/tracking" className="transition-colors hover:text-orange-text">
            Track
          </Link>
          <Link href="/resources" className="transition-colors hover:text-orange-text">
            Resources
          </Link>
          <Link href="/about" className="transition-colors hover:text-orange-text">
            About
          </Link>
          <Link href="/contact" className="transition-colors hover:text-orange-text">
            Contact
          </Link>
        </nav>

        <div className="flex items-center gap-4">
          <Link
            href="/login"
            className="hidden items-center gap-2 text-sm font-bold text-ink transition-colors hover:text-orange-text md:inline-flex"
          >
            <LogIn className="size-4" aria-hidden="true" />
            <span>Sign in</span>
          </Link>
          <Link
            href="/quote"
            className="inline-flex min-h-11 items-center gap-3 rounded-md bg-orange px-4 py-2.5 text-xs font-bold text-navy-deep transition-colors hover:bg-orange-hover sm:text-sm"
          >
            <span>Plan your shipment</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
          <button
            type="button"
            aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((open) => !open)}
            className="inline-flex size-11 items-center justify-center rounded-md text-navy lg:hidden"
          >
            {mobileOpen ? <X className="size-6" /> : <Menu className="size-6" />}
          </button>
        </div>
      </div>

      {mobileOpen ? (
        <nav
          aria-label="Mobile navigation"
          className="border-t border-border bg-white px-6 py-4 shadow-md lg:hidden"
        >
          <div className="flex flex-col gap-1">
            {SOLUTION_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-md px-2 py-2.5 text-sm font-semibold text-ink hover:bg-surface"
              >
                {item.label}
              </Link>
            ))}
            <Link
              href="/platform"
              onClick={() => setMobileOpen(false)}
              className="rounded-md px-2 py-2.5 text-sm font-semibold text-ink hover:bg-surface"
            >
              Platform
            </Link>
            <Link
              href="/tracking"
              onClick={() => setMobileOpen(false)}
              className="rounded-md px-2 py-2.5 text-sm font-semibold text-ink hover:bg-surface"
            >
              Track shipment
            </Link>
            <Link
              href="/resources"
              onClick={() => setMobileOpen(false)}
              className="rounded-md px-2 py-2.5 text-sm font-semibold text-ink hover:bg-surface"
            >
              Resources
            </Link>
            <Link
              href="/about"
              onClick={() => setMobileOpen(false)}
              className="rounded-md px-2 py-2.5 text-sm font-semibold text-ink hover:bg-surface"
            >
              About
            </Link>
            <Link
              href="/quote"
              onClick={() => setMobileOpen(false)}
              className="rounded-md px-2 py-2.5 text-sm font-semibold text-ink hover:bg-surface"
            >
              Request a quote
            </Link>
            <Link
              href="/contact"
              onClick={() => setMobileOpen(false)}
              className="rounded-md px-2 py-2.5 text-sm font-semibold text-ink hover:bg-surface"
            >
              Contact
            </Link>
            <Link
              href="/login"
              onClick={() => setMobileOpen(false)}
              className="mt-2 inline-flex min-h-11 items-center justify-center rounded-md bg-navy px-4 py-2.5 text-sm font-bold text-white"
            >
              Sign in to workspace
            </Link>
          </div>
        </nav>
      ) : null}
    </header>
  )
}

export function PublicFooter() {
  return (
    <footer className="border-t border-border bg-[#f6f8fa] text-ink">
      <div className="mx-auto max-w-[1240px] px-6 py-12 lg:px-14">
        <div className="grid gap-10 md:grid-cols-[1.6fr_1fr_1fr_1fr]">
          <div>
            <BrandLogo href="/" tone="dark" size="sm" />
            <p className="mt-4 max-w-xs text-xs leading-relaxed text-muted-foreground">
              Business shipping with clarity and a sense of forward movement across ocean, air, and
              road routes.
            </p>
          </div>

          <div className="flex flex-col gap-2.5 text-xs text-muted-foreground">
            <strong className="mb-1 text-xs font-bold text-ink">Shipping solutions</strong>
            <Link href="/services" className="hover:underline">
              All solutions
            </Link>
            <Link href="/ocean-freight" className="hover:underline">
              Ocean freight
            </Link>
            <Link href="/air-freight" className="hover:underline">
              Air freight
            </Link>
            <Link href="/road-freight" className="hover:underline">
              Road freight
            </Link>
            <Link href="/shipment-visibility" className="hover:underline">
              Shipment visibility
            </Link>
          </div>

          <div className="flex flex-col gap-2.5 text-xs text-muted-foreground">
            <strong className="mb-1 text-xs font-bold text-ink">Platform & company</strong>
            <Link href="/platform" className="hover:underline">
              ShipSwift platform
            </Link>
            <Link href="/business-shipping" className="hover:underline">
              Business shipping
            </Link>
            <Link href="/resources" className="hover:underline">
              Shipping resources
            </Link>
            <Link href="/about" className="hover:underline">
              About ShipSwift
            </Link>
            <Link href="/app" className="hover:underline">
              Mobile app
            </Link>
            <Link href="/contact" className="hover:underline">
              Contact us
            </Link>
          </div>

          <div className="flex flex-col gap-2.5 text-xs text-muted-foreground">
            <strong className="mb-1 text-xs font-bold text-ink">Account & legal</strong>
            <Link href="/login" className="hover:underline">
              Sign in
            </Link>
            <Link href="/signup" className="hover:underline">
              Create account
            </Link>
            <Link href="/privacy" className="hover:underline">
              Privacy policy
            </Link>
            <Link href="/terms" className="hover:underline">
              Terms of use
            </Link>
            <Link href="/cookies" className="hover:underline">
              Cookies & storage
            </Link>
            <Link href="/contact#account-deletion" className="hover:underline">
              Request account deletion
            </Link>
          </div>
        </div>

        <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-5 text-[11px] text-muted-foreground">
          <span>© 2026 ShipSwift</span>
          <div className="flex items-center gap-5">
            <Link href="/privacy" className="hover:underline">
              Privacy
            </Link>
            <Link href="/terms" className="hover:underline">
              Terms
            </Link>
            <Link href="/cookies" className="hover:underline">
              Cookies
            </Link>
          </div>
        </div>
      </div>
    </footer>
  )
}
