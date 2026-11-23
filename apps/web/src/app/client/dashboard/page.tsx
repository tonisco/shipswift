import { ScaffoldNotice } from "@/components/scaffold-notice"

export default function ClientDashboardPlaceholderPage() {
  return (
    <ScaffoldNotice
      badge="R2 Client Shell"
      title="Client Workspace"
      description="Customer shipping overview, quotes, bookings, documents, and billing screens will live under /client/* once R1 session guards and R2 workflows ship."
      actions={[{ href: "/", label: "Return Home", variant: "dark" }]}
    />
  )
}
