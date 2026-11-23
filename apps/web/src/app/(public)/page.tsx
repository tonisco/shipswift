import { ScaffoldNotice } from "@/components/scaffold-notice"

export default function PublicHomePage() {
  return (
    <ScaffoldNotice
      badge="R0 Foundation"
      title="ShipSwift Next.js & DDD Workspace"
      description="Application foundation scaffolded with Next.js App Router, Prisma configuration, pg-boss background worker, DDD module boundaries, OpenAPI health/readiness endpoints, and shared Expo mobile client."
      actions={[
        { href: "/login", label: "Account Sign In (R1)", variant: "primary" },
        { href: "/client/dashboard", label: "Client Portal Shell", variant: "dark" },
        { href: "/admin/dashboard", label: "Admin Portal Shell", variant: "dark" },
      ]}
    />
  )
}
