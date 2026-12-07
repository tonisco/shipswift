import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { buildScopedCacheKey, createOfflineCache } from "../src/lib/offline-cache-core.ts"
import {
  createOfflineQueue,
  MAX_QUEUED_WRITES,
  type OfflineStorageAdapter,
} from "../src/lib/offline-queue-core.ts"
import { assertSafeApiBaseUrl } from "../src/lib/url-safety.ts"

function createMemoryStorage(): OfflineStorageAdapter {
  const map = new Map<string, string>()
  return {
    async getItem(key) {
      return map.get(key) ?? null
    },
    async setItem(key, value) {
      map.set(key, value)
    },
    async removeItem(key) {
      map.delete(key)
    },
  }
}

describe("mobile offline queue, scoped cache, and transport safety", () => {
  it("enqueues mutations with stable idempotency keys and flushes FIFO on reconnect", async () => {
    const queue = createOfflineQueue(createMemoryStorage())

    const first = await queue.enqueueOfflineWrite({
      method: "POST",
      path: "/notifications/read",
      body: JSON.stringify({ notificationIds: ["n1"] }),
      idempotencyKey: "mob-idem-1",
      requestId: "req-1",
    })
    const second = await queue.enqueueOfflineWrite({
      method: "PATCH",
      path: "/bookings/b1",
      body: JSON.stringify({ contactName: "Alex" }),
      idempotencyKey: "mob-idem-2",
      requestId: "req-2",
    })
    const third = await queue.enqueueOfflineWrite({
      method: "POST",
      path: "/companies/c1/leave",
      body: "{}",
      idempotencyKey: "mob-idem-3",
      requestId: "req-3",
    })

    assert.equal((await queue.listPendingWrites()).length, 3)

    const seenKeys: string[] = []
    const flushResult = await queue.flushPendingWrites(async (item) => {
      seenKeys.push(item.idempotencyKey)
      if (item.id === first.id) return { status: 200 }
      if (item.id === second.id) return { status: 422 }
      return { status: 503 }
    })

    assert.deepEqual(seenKeys, ["mob-idem-1", "mob-idem-2", "mob-idem-3"])
    assert.deepEqual(flushResult, {
      processed: 2,
      succeeded: 1,
      dropped: 1,
      remaining: 1,
    })

    const remaining = await queue.listPendingWrites()
    assert.equal(remaining.length, 1)
    assert.equal(remaining[0]?.id, third.id)
    assert.equal(remaining[0]?.idempotencyKey, "mob-idem-3")
  })

  it("caps queued writes to MAX_QUEUED_WRITES", async () => {
    const queue = createOfflineQueue(createMemoryStorage())
    for (let i = 0; i < MAX_QUEUED_WRITES + 5; i += 1) {
      await queue.enqueueOfflineWrite({
        method: "POST",
        path: `/items/${i}`,
        body: "{}",
        idempotencyKey: `k-${i}`,
      })
    }
    const items = await queue.listPendingWrites()
    assert.equal(items.length, MAX_QUEUED_WRITES)
    assert.equal(items[0]?.path, "/items/5")
  })

  it("shares scoped cache keys across cold starts using last_workspace pointer", async () => {
    const cache = createOfflineCache(createMemoryStorage())
    const pointer = { userId: "user-123", companyId: "company-abc" }
    await cache.setLastWorkspace(pointer)

    const writeKey = buildScopedCacheKey("shipswift_mobile_shipments_v1_", pointer)
    await cache.writeCachedSnapshot(writeKey, [{ id: "ship-1" }], "2026-12-11T10:00:00.000Z")

    const restoredPointer = await cache.getLastWorkspace()
    const readKey = buildScopedCacheKey("shipswift_mobile_shipments_v1_", restoredPointer)
    assert.equal(readKey, writeKey)

    const snapshot = await cache.readCachedSnapshot<{ id: string }>(readKey)
    assert.equal(snapshot?.items[0]?.id, "ship-1")
    assert.equal(snapshot?.lastSyncedAt, "2026-12-11T10:00:00.000Z")
  })

  it("enforces HTTPS API origins in production while permitting local dev HTTP", () => {
    assert.equal(assertSafeApiBaseUrl("http://localhost:3000/", true), "http://localhost:3000")
    assert.throws(
      () => assertSafeApiBaseUrl("http://api.shipswift.example", false),
      /must use HTTPS/i,
    )
    assert.equal(
      assertSafeApiBaseUrl("https://app.shipswift.com/", false),
      "https://app.shipswift.com",
    )
  })
})
