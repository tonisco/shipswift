# ShipSwift Operational Runbooks

Runbooks introduced progressively from R0:

- `database-restore.md` (R0): PostgreSQL backup verification and restore drill procedure.
- `deployment-and-rollback.md` (R0+): Staging/production deployment order, migration checks, health/readiness verification, and rollback steps.
- `provider-outage.md` (R1+): Steps to pause instructions, retain webhooks, and reconcile ambiguous external provider calls.
