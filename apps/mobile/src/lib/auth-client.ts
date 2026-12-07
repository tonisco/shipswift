import { expoClient } from "@better-auth/expo/client"
import { twoFactorClient } from "better-auth/client/plugins"
import { createAuthClient } from "better-auth/react"
import Constants from "expo-constants"
import * as SecureStore from "expo-secure-store"

import { assertSafeApiBaseUrl } from "./url-safety"

export { assertSafeApiBaseUrl }

function resolveApiOrigin(): string {
  const extra = Constants.expoConfig?.extra as { apiUrl?: unknown } | undefined
  const configured =
    process.env.EXPO_PUBLIC_API_URL ??
    (typeof extra?.apiUrl === "string" ? extra.apiUrl : undefined) ??
    "http://localhost:3000"
  const isDev = typeof __DEV__ !== "undefined" ? __DEV__ : process.env.NODE_ENV !== "production"
  return assertSafeApiBaseUrl(configured, isDev)
}

export const AUTH_BASE_URL = resolveApiOrigin()

export const authClient = createAuthClient({
  baseURL: AUTH_BASE_URL,
  plugins: [
    expoClient({
      scheme: "shipswift",
      storagePrefix: "shipswift",
      storage: SecureStore,
    }),
    twoFactorClient(),
  ],
})
