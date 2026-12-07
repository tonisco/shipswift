import * as SecureStore from "expo-secure-store"
import { Platform } from "react-native"

import { createOfflineCache } from "./offline-cache-core"
import type { OfflineStorageAdapter } from "./offline-queue-core"

const memoryFallback = new Map<string, string>()

const storageAdapter: OfflineStorageAdapter = {
  async getItem(key) {
    if (Platform.OS === "web") {
      return memoryFallback.get(key) ?? null
    }
    try {
      return await SecureStore.getItemAsync(key)
    } catch {
      return memoryFallback.get(key) ?? null
    }
  },
  async setItem(key, value) {
    if (Platform.OS === "web") {
      memoryFallback.set(key, value)
      return
    }
    try {
      await SecureStore.setItemAsync(key, value)
    } catch {
      memoryFallback.set(key, value)
    }
  },
}

const cache = createOfflineCache(storageAdapter)

export { buildScopedCacheKey, type WorkspacePointer } from "./offline-cache-core"
export const setLastWorkspace = cache.setLastWorkspace
export const getLastWorkspace = cache.getLastWorkspace
export const readCachedSnapshot = cache.readCachedSnapshot
export const writeCachedSnapshot = cache.writeCachedSnapshot
