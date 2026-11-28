import { Suspense } from "react"

import { AuthShell } from "@/components/auth-shell"
import { TwoFactorSetupView } from "@/components/two-factor-forms"

export default function TwoFactorSetupPage() {
  return (
    <AuthShell
      eyebrow="Account protection"
      title="Add a second step."
      intro="Enroll an authenticator application to protect your ShipSwift account and company workspace."
    >
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading setup...</p>}>
        <TwoFactorSetupView />
      </Suspense>
    </AuthShell>
  )
}
