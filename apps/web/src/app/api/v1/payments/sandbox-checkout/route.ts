import { NextResponse } from "next/server"

import { formatMinorAmount } from "@/contracts/money"
import {
  createBillingRepo,
  createSandboxPaymentGateway,
  signSandboxWebhook,
} from "@/server/composition/billing"
import { getServerEnv } from "@/server/config/env"
import { handlePaymentWebhook } from "@/server/modules/billing/application/use-cases"

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

export async function GET(request: Request): Promise<NextResponse> {
  const gateway = createSandboxPaymentGateway()
  if (!gateway) {
    return NextResponse.json({ error: { message: "Not found." } }, { status: 404 })
  }

  const { searchParams } = new URL(request.url)
  const sessionId = searchParams.get("sessionId")?.trim() ?? ""
  const session = sessionId ? await gateway.readSession(sessionId) : null
  if (!session) {
    return NextResponse.json(
      { error: { message: "Sandbox checkout session not found." } },
      { status: 404 },
    )
  }

  const formatted = formatMinorAmount(session.currency, session.amountMinor)
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>ShipSwift Sandbox Checkout · ${escapeHtml(session.invoiceNumber)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 32px; }
    main { max-width: 520px; margin: 40px auto; background: #fff; border: 1px solid #cbd5e1; border-radius: 16px; padding: 28px; box-shadow: 0 8px 24px rgba(15, 23, 42, 0.06); }
    h1 { font-size: 1.25rem; margin: 0 0 8px; }
    p { color: #475569; font-size: 0.95rem; line-height: 1.5; }
    .amount { font-size: 1.75rem; font-weight: 700; margin: 16px 0; color: #0f172a; }
    .meta { background: #f1f5f9; border-radius: 10px; padding: 12px 14px; font-size: 0.85rem; margin-bottom: 20px; }
    .actions { display: flex; flex-direction: column; gap: 10px; }
    button, a.btn { display: inline-block; width: 100%; box-sizing: border-box; text-align: center; padding: 12px 16px; border-radius: 10px; font-weight: 600; font-size: 0.95rem; cursor: pointer; text-decoration: none; border: 1px solid transparent; }
    .primary { background: #0f172a; color: #fff; }
    .danger { background: #fff1f2; color: #9f1239; border-color: #fecdd3; }
    .secondary { background: #fff; color: #334155; border-color: #cbd5e1; }
  </style>
</head>
<body>
  <main>
    <h1>Non-Production Payment Simulator</h1>
    <p>Sandbox hosted checkout for invoice <strong>${escapeHtml(session.invoiceNumber)}</strong>.</p>
    <div class="amount">${escapeHtml(formatted)}</div>
    <div class="meta">
      <div><strong>Session:</strong> ${escapeHtml(session.sessionId)}</div>
      <div><strong>Status:</strong> ${escapeHtml(session.status)}</div>
    </div>
    <div class="actions">
      <form method="POST" action="/api/v1/payments/sandbox-checkout">
        <input type="hidden" name="sessionId" value="${escapeHtml(session.sessionId)}" />
        <input type="hidden" name="action" value="succeed" />
        <button class="primary" type="submit">Authorize &amp; Pay ${escapeHtml(formatted)}</button>
      </form>
      <form method="POST" action="/api/v1/payments/sandbox-checkout">
        <input type="hidden" name="sessionId" value="${escapeHtml(session.sessionId)}" />
        <input type="hidden" name="action" value="fail" />
        <button class="danger" type="submit">Simulate Card Decline / Failure</button>
      </form>
      <a class="btn secondary" href="${escapeHtml(session.returnUrl)}?paid=true">Return without Completing (Test Unverified Redirect)</a>
    </div>
  </main>
</body>
</html>`

  return new NextResponse(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  })
}

export async function POST(request: Request): Promise<NextResponse> {
  const gateway = createSandboxPaymentGateway()
  if (!gateway) {
    return NextResponse.json({ error: { message: "Not found." } }, { status: 404 })
  }

  let sessionId = ""
  let action = ""
  let emitWebhook = true

  const contentType = request.headers.get("content-type") ?? ""
  if (contentType.includes("application/json")) {
    const body = (await request.json().catch(() => ({}))) as {
      sessionId?: string
      action?: string
      emitWebhook?: boolean
    }
    sessionId = body.sessionId?.trim() ?? ""
    action = body.action?.trim() ?? ""
    emitWebhook = body.emitWebhook ?? true
  } else {
    const form = await request.formData()
    sessionId = String(form.get("sessionId") ?? "").trim()
    action = String(form.get("action") ?? "").trim()
  }

  const session = sessionId ? await gateway.readSession(sessionId) : null
  if (!session) {
    return NextResponse.json(
      { error: { message: "Sandbox checkout session not found." } },
      { status: 404 },
    )
  }

  const nowIso = new Date().toISOString()
  let nextStatus = session.status
  let eventType = "payment.updated"
  let failureCode: string | null = null
  let failureMessage: string | null = null
  let redirectTarget = session.returnUrl

  if (action === "succeed") {
    nextStatus = "succeeded"
    eventType = "payment.succeeded"
  } else if (action === "fail") {
    nextStatus = "failed"
    eventType = "payment.failed"
    failureCode = "card_declined"
    failureMessage = "Simulated card decline from non-production sandbox checkout."
    redirectTarget = session.cancelUrl
  } else if (action === "cancel") {
    nextStatus = "cancelled"
    eventType = "payment.cancelled"
    failureCode = "user_cancelled"
    failureMessage = "Customer cancelled checkout."
    redirectTarget = session.cancelUrl
  } else {
    return NextResponse.json({ error: { message: "Invalid sandbox action." } }, { status: 400 })
  }

  await gateway.writeSession({
    ...session,
    status: nextStatus,
    failureCode,
    failureMessage,
    settledAt: nextStatus === "succeeded" ? nowIso : null,
  })

  if (emitWebhook) {
    const env = getServerEnv()
    const secret =
      env.SANDBOX_PAYMENT_WEBHOOK_SECRET ?? env.BETTER_AUTH_SECRET ?? "sandbox-dev-secret"
    const rawBody = JSON.stringify({
      externalEventId: `sbx_evt_${session.sessionId}_${nextStatus}`,
      eventType,
      paymentAttemptId: session.paymentAttemptId,
      providerSessionId: session.sessionId,
      providerPaymentId: session.providerPaymentId,
      status: nextStatus,
      amountMinor: session.amountMinor,
      currency: session.currency,
      failureCode,
      failureMessage,
      occurredAt: nowIso,
    })
    const sig = signSandboxWebhook(rawBody, secret)
    const headers = new Headers({
      "content-type": "application/json",
      "x-shipswift-payment-signature": sig,
    })
    await handlePaymentWebhook(createBillingRepo(), gateway, {
      rawBody,
      headers,
      requestId: `sbx-webhook-${session.sessionId}`,
    })
  }

  if (contentType.includes("application/json")) {
    return NextResponse.json(
      { data: { sessionId: session.sessionId, status: nextStatus, redirectUrl: redirectTarget } },
      { status: 200 },
    )
  }

  return NextResponse.redirect(redirectTarget, 303)
}
