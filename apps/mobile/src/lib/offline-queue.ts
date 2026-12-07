import * as SecureStore from "expo-secure-store"
import { Platform } from "react-native"

import {
  createOfflineQueue,
  type OfflineStorageAdapter,
  type QueuedWrite,
} from "./offline-queue-core"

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
  async removeItem(key) {
    if (Platform.OS === "web") {
      memoryFallback.delete(key)
      return
    }
    try {
      await SecureStore.deleteItemAsync(key)
    } catch {
      memoryFallback.delete(key)
    }
  },
}

const queue = createOfflineQueue(storageAdapter)

export type { FlushResult, QueuedWrite } from "./offline-queue-core"
export const listPendingWrites = queue.listPendingWrites
export const enqueueOfflineWrite = queue.enqueueOfflineWrite
export const removePendingWrite = queue.removePendingWrite
export const flushPendingWrites = (
  execute: (item: QueuedWrite) => Promise<{ readonly status: number }>,
) => queue.flushPendingWrites(execute)
