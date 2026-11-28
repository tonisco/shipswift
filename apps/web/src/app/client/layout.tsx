import type { ReactNode } from "react"

export default function ClientLayout({ children }: { readonly children: ReactNode }) {
  return <>{children}</>
}
