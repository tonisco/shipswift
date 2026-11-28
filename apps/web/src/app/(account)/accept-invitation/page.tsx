import { Suspense } from "react"

import { AcceptInvitationView } from "@/components/auth-forms"
import { AuthShell } from "@/components/auth-shell"

export default function AcceptInvitationPage() {
  return (
    <AuthShell
      eyebrow="Team invitation"
      title="Good people. Going further."
      intro="Review the company invitation details before joining the ShipSwift workspace."
    >
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading invitation...</p>}>
        <AcceptInvitationView />
      </Suspense>
    </AuthShell>
  )
}
