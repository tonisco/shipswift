import { Pool } from "pg"

import { getServerEnv } from "../config/env"

let pool: Pool | null = null

/**
 * Returns a shared pg Pool when DATABASE_URL is configured.
 */
export function getPgPool(): Pool | null {
  const { DATABASE_URL } = getServerEnv()
  if (!DATABASE_URL) {
    return null
  }

  if (!pool) {
    pool = new Pool({
      connectionString: DATABASE_URL,
      max: 5,
      connectionTimeoutMillis: 3000,
    })
  }

  return pool
}

/**
 * Verifies PostgreSQL connectivity using a lightweight SELECT 1 query.
 */
export async function checkDatabaseConnection(): Promise<boolean> {
  const activePool = getPgPool()
  if (!activePool) {
    return false
  }

  try {
    await activePool.query("SELECT 1")
    await activePool.query("SELECT 1 FROM outbox_events LIMIT 1")
    return true
  } catch {
    return false
  }
}

export async function closePgPool(): Promise<void> {
  if (pool) {
    await pool.end()
    pool = null
  }
}
