import { Suspense } from "react"

import { ResetPasswordForm } from "@/components/auth-forms"
import { AuthShell } from "@/components/auth-shell"

export default function ResetPasswordPage() {
  return (
    <AuthShell
      eyebrow="Reset password"
      title="A fresh start."
      intro="Choose a new password of at least 8 characters for your ShipSwift account."
    >
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading reset form...</p>}>
        <ResetPasswordForm />
      </Suspense>
    </AuthShell>
  )
}
