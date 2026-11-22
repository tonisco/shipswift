# Runbook: External Provider Outage & Reconciliation (R1+)

## Scope

Covers outages or degraded webhook delivery for email (`Resend`), object storage (`S3`), payment gateways (`Stripe`/`Paystack`), and carrier APIs.

## Core Invariants

- Never mark an ambiguous external write (payment capture, refund, carrier reservation) as succeeded without provider verification.
- Keep outbox events and webhook logs deduplicated by external event ID / idempotency key.
- Never silently drop failed jobs; retain them in the failed-job queue for operator visibility and replay.

## Steps During an Outage

1. **Detect & contain**
   - Inspect worker failed-job logs and `/admin/integrations` health status.
   - If authentication/verification emails are affected, check synchronous vs. queued send policy and retry backlog.

2. **Pause or isolate affected outbound workflows**
   - Allow database transactions and outbox writes to continue for safe internal state, or temporarily disable affected optional provider actions via composition-root feature configuration.
   - Keep inbound webhook endpoints accepting and persisting signature-verified payloads for deferred processing.

3. **Reconcile ambiguous operations**
   - For payments/refunds stuck in `pending` or `unknown`: run provider reconciliation (`POST /api/v1/payments/{paymentId}/reconcile`) to query authoritative status.
   - For carrier reservations: confirm whether a booking reference was created upstream before retrying reservation to prevent duplicate shipments.

4. **Replay & close**
   - Replay dead-lettered jobs or failed integration events using their original idempotency / deduplication key.
   - Verify outbox backlog drains to zero and record incident timeline in the post-incident log.
