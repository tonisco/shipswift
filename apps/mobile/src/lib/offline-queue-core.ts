export interface OfflineStorageAdapter {
  getItem(key: string): Promise<string | null>
  setItem(key: string, value: string): Promise<void>
  removeItem?(key: string): Promise<void>
}

export interface QueuedWrite {
  readonly id: string
  readonly method: "POST" | "PATCH"
  readonly path: string
  readonly body: string
  readonly idempotencyKey: string
  readonly requestId: string
  readonly createdAt: string
}

export interface EnqueueOfflineWriteInput {
  readonly method: "POST" | "PATCH"
  readonly path: string
  readonly body: string
  readonly idempotencyKey?: string
  readonly requestId?: string
}

export interface FlushResult {
  readonly processed: number
  readonly succeeded: number
  readonly dropped: number
  readonly remaining: number
}

export const OFFLINE_QUEUE_STORAGE_KEY = "shipswift_mobile_offline_queue_v1"
export const MAX_QUEUED_WRITES = 25

function generateOpaqueId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

function isValidQueuedWrite(value: unknown): value is QueuedWrite {
  if (!value || typeof value !== "object") return false
  const record = value as Record<string, unknown>
  return (
    typeof record.id === "string" &&
    (record.method === "POST" || record.method === "PATCH") &&
    typeof record.path === "string" &&
    typeof record.body === "string" &&
    typeof record.idempotencyKey === "string" &&
    typeof record.requestId === "string" &&
    typeof record.createdAt === "string"
  )
}

export function createOfflineQueue(storage: OfflineStorageAdapter) {
  async function listPendingWrites(): Promise<readonly QueuedWrite[]> {
    try {
      const raw = await storage.getItem(OFFLINE_QUEUE_STORAGE_KEY)
      if (!raw) return []
      const parsed = JSON.parse(raw) as unknown
      if (!Array.isArray(parsed)) return []
      return parsed.filter(isValidQueuedWrite)
    } catch {
      return []
    }
  }

  async function saveQueue(items: readonly QueuedWrite[]): Promise<void> {
    if (items.length === 0 && storage.removeItem) {
      await storage.removeItem(OFFLINE_QUEUE_STORAGE_KEY)
      return
    }
    await storage.setItem(OFFLINE_QUEUE_STORAGE_KEY, JSON.stringify(items))
  }

  async function enqueueOfflineWrite(input: EnqueueOfflineWriteInput): Promise<QueuedWrite> {
    const existing = await listPendingWrites()
    const item: QueuedWrite = {
      id: generateOpaqueId("ow"),
      method: input.method,
      path: input.path,
      body: input.body,
      idempotencyKey: input.idempotencyKey?.trim() || generateOpaqueId("idem"),
      requestId: input.requestId?.trim() || generateOpaqueId("req"),
      createdAt: new Date().toISOString(),
    }
    const next = [...existing, item].slice(-MAX_QUEUED_WRITES)
    await saveQueue(next)
    return item
  }

  async function removePendingWrite(id: string): Promise<void> {
    const existing = await listPendingWrites()
    const next = existing.filter((item) => item.id !== id)
    if (next.length !== existing.length) {
      await saveQueue(next)
    }
  }

  async function flushPendingWrites(
    execute: (item: QueuedWrite) => Promise<{ readonly status: number }>,
  ): Promise<FlushResult> {
    const existing = await listPendingWrites()
    if (existing.length === 0) {
      return { processed: 0, succeeded: 0, dropped: 0, remaining: 0 }
    }

    const remainingItems: QueuedWrite[] = []
    let succeeded = 0
    let dropped = 0

    for (let i = 0; i < existing.length; i += 1) {
      const item = existing[i]!
      try {
        const res = await execute(item)
        if (res.status >= 200 && res.status < 300) {
          succeeded += 1
          continue
        }
        // Retry transient rate limits or server timeouts/5xx later.
        if (res.status === 408 || res.status === 429 || res.status >= 500) {
          remainingItems.push(...existing.slice(i))
          break
        }
        // Non-retryable 4xx error — drop so it doesn't poison the queue forever.
        dropped += 1
      } catch {
        // Network still unreachable — preserve remaining FIFO items.
        remainingItems.push(...existing.slice(i))
        break
      }
    }

    await saveQueue(remainingItems)
    return {
      processed: existing.length - remainingItems.length,
      succeeded,
      dropped,
      remaining: remainingItems.length,
    }
  }

  return {
    listPendingWrites,
    enqueueOfflineWrite,
    removePendingWrite,
    flushPendingWrites,
  }
}
