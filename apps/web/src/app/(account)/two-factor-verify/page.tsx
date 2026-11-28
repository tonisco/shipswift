import { Suspense } from "react"

import { AuthShell } from "@/components/auth-shell"
import { TwoFactorVerifyForm } from "@/components/two-factor-forms"

export default function TwoFactorVerifyPage() {
  return (
    <AuthShell
      eyebrow="Two-factor challenge"
      title="Confirm it’s you."
      intro="Enter the current 6-digit code from your authenticator app to verify this session."
    >
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading challenge...</p>}>
        <TwoFactorVerifyForm />
      </Suspense>
    </AuthShell>
  )
}
