import { ScaffoldNotice } from "@/components/scaffold-notice"

export default function AdminDashboardPlaceholderPage() {
  return (
    <ScaffoldNotice
      badge="R2 Operations Shell"
      title="Operations & Finance Workspace"
      description="Staff quote pricing, booking confirmations, intake inspections, and financial approvals will live under /admin/* behind mandatory 2FA assurance."
      actions={[{ href: "/", label: "Return Home", variant: "dark" }]}
    />
  )
}
