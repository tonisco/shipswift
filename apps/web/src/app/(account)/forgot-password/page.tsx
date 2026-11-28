import { ForgotPasswordForm } from "@/components/auth-forms"
import { AuthShell } from "@/components/auth-shell"

export default function ForgotPasswordPage() {
  return (
    <AuthShell
      eyebrow="Password recovery"
      title="Let’s get you back in."
      intro="Enter the email address for your ShipSwift account to receive a password reset link."
    >
      <ForgotPasswordForm />
    </AuthShell>
  )
}
