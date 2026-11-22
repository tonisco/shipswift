# Runbook: PostgreSQL Backup & Restore Drill (R0)

## Purpose

Verify that automated PostgreSQL backups can be restored cleanly into an isolated target database and pass schema/application readiness checks before accepting pilot traffic.

## Frequency

- Before R1 pilot launch and monthly thereafter.
- After any destructive migration or backup retention policy change.

## Procedure

1. **Provision isolated restore target**
   - Create a temporary PostgreSQL database or staging instance (never restore over production in place).
   - Export `RESTORE_DATABASE_URL` pointing to the isolated target.

2. **Restore latest snapshot / logical dump**
   - Restore from the managed PostgreSQL point-in-time snapshot or `pg_restore` archive.
   - Record backup timestamp, restore start time, and restore completion time.

3. **Verify schema & migrations**
   - From `shipswift-site/`:
     ```sh
     DATABASE_URL="$RESTORE_DATABASE_URL" pnpm --filter @shipswift/web exec prisma migrate status
     ```
   - Confirm zero pending or failed migrations.

4. **Verify data integrity & readiness**
   - Spot-check row counts across companies, memberships, quotes, bookings, shipments, invoices, and `outbox_events`.
   - Start staging web + worker against the restored target and verify `GET /api/v1/health` and `GET /api/v1/ready` return `200`.

5. **Record evidence & tear down**
   - Log RPO (backup age), RTO (total restore duration), and operator sign-off.
   - Destroy the temporary restore target once verified.
