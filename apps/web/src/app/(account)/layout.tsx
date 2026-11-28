import type { ReactNode } from "react"

export default function AccountLayout({ children }: { readonly children: ReactNode }) {
  return (
    <div className="text-ink min-h-screen bg-white">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-md focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-navy"
      >
        Skip to content
      </a>
      {children}
    </div>
  )
}
