import type { OfflineStorageAdapter } from "./offline-queue-core"

export interface WorkspacePointer {
  readonly userId: string
  readonly companyId: string | null
}

export const LAST_WORKSPACE_KEY = "shipswift_mobile_last_workspace_v1"

export function buildScopedCacheKey(prefix: string, pointer: WorkspacePointer | null): string {
  return `${prefix}${pointer?.userId ?? "last"}_${pointer?.companyId ?? "default"}`
}

export function createOfflineCache(storage: OfflineStorageAdapter) {
  async function setLastWorkspace(pointer: WorkspacePointer): Promise<void> {
    try {
      await storage.setItem(LAST_WORKSPACE_KEY, JSON.stringify(pointer))
    } catch {
      // Ignore optional cache storage quota errors.
    }
  }

  async function getLastWorkspace(): Promise<WorkspacePointer | null> {
    try {
      const raw = await storage.getItem(LAST_WORKSPACE_KEY)
      if (!raw) return null
      const parsed = JSON.parse(raw) as Partial<WorkspacePointer>
      if (typeof parsed.userId !== "string" || parsed.userId.length === 0) return null
      return {
        userId: parsed.userId,
        companyId: typeof parsed.companyId === "string" ? parsed.companyId : null,
      }
    } catch {
      return null
    }
  }

  async function readCachedSnapshot<T>(key: string): Promise<{
    readonly items: readonly T[]
    readonly lastSyncedAt: string
  } | null> {
    try {
      const raw = await storage.getItem(key)
      if (!raw) return null
      const parsed = JSON.parse(raw) as {
        items?: T[]
        lastSyncedAt?: string
      }
      if (!Array.isArray(parsed.items) || typeof parsed.lastSyncedAt !== "string") return null
      return { items: parsed.items, lastSyncedAt: parsed.lastSyncedAt }
    } catch {
      return null
    }
  }

  async function writeCachedSnapshot<T>(
    key: string,
    items: readonly T[],
    lastSyncedAt: string,
    maxItems = 12,
  ): Promise<void> {
    try {
      await storage.setItem(
        key,
        JSON.stringify({
          items: items.slice(0, maxItems),
          lastSyncedAt,
        }),
      )
    } catch {
      // Ignore optional cache storage quota errors.
    }
  }

  return {
    setLastWorkspace,
    getLastWorkspace,
    readCachedSnapshot,
    writeCachedSnapshot,
  }
}
