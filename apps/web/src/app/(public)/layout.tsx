import Link from "next/link"
import type { ReactNode } from "react"

export default function PublicLayout({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-white/10 bg-navy-deep text-white">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-6 py-4">
          <Link href="/" className="flex items-center gap-2.5 text-lg font-bold tracking-tight">
            <span className="inline-block size-2.5 rounded-full bg-orange" aria-hidden="true" />
            <span>ShipSwift</span>
          </Link>
          <nav aria-label="Primary" className="flex flex-wrap gap-4 text-sm text-slate-200">
            <Link href="/" className="transition-colors hover:text-white">
              Home
            </Link>
            <Link href="/login" className="transition-colors hover:text-white">
              Sign in
            </Link>
            <Link href="/client/dashboard" className="transition-colors hover:text-white">
              Client
            </Link>
            <Link href="/admin/dashboard" className="transition-colors hover:text-white">
              Admin
            </Link>
            <a href="/api/v1/health" className="transition-colors hover:text-white">
              API Health
            </a>
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-10">{children}</main>
    </div>
  )
}
