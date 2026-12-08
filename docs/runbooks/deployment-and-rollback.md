# Deployment and Rollback Runbook (R0+)

## 1. Pre-Deployment Checks

1. Verify environment configuration against `.env.example` (never expose secrets in `NEXT_PUBLIC_*` or `EXPO_PUBLIC_*`).
2. Confirm PostgreSQL backup snapshot succeeded before applying schema changes (see `database-restore.md`).
3. Run release verification from `shipswift-site/`:
   - `pnpm --filter @shipswift/web db:generate`
   - `pnpm --filter @shipswift/web typecheck`
   - `pnpm --filter @shipswift/web lint`
   - `pnpm --filter @shipswift/web test`
   - `pnpm --filter @shipswift/web worker:build`
   - `pnpm --filter @shipswift/web build`

## 2. Database Migrations & Worker Rollout

1. Apply pending migrations safely before shifting web traffic:
   ```sh
   pnpm --filter @shipswift/web db:deploy
   ```
2. For initial staging environments, apply idempotent seed data:
   ```sh
   pnpm --filter @shipswift/web db:seed
   ```
3. Deploy the web server (`pnpm --filter @shipswift/web start`) and the standalone background worker (`pnpm --filter @shipswift/web worker:start`).

## 3. Post-Deploy Health & Readiness Verification

1. Confirm liveness: `GET /api/v1/health` returns HTTP `200` with `{ data: { status: "ok" } }`.
2. Confirm database + outbox readiness: `GET /api/v1/ready` returns HTTP `200` with `{ data: { status: "ready", database: "connected" } }`.
3. Run a one-shot worker check in staging to confirm outbox drain and overdue SLA sweep:
   ```sh
   node apps/web/dist-worker/worker/index.js --once
   ```
4. Inspect `/admin/activity` for any failed background jobs (`GET /api/v1/jobs/failed`).

## 4. Rollback Procedure

1. Stop the incoming deployment of web and worker processes and restore the previous immutable container/build artifact.
2. Do **not** blindly run destructive down-migrations in production; if a migration is backward-compatible (additive columns/tables), keep the schema and roll back only application binaries.
3. If a migration introduced a breaking database issue, follow `database-restore.md` to restore from the pre-deploy snapshot into a verified target, re-point `DATABASE_URL`, and replay failed outbox jobs via `/admin/activity` once healthy.
