import type { ConfigContext, ExpoConfig } from "expo/config"

export default ({ config }: ConfigContext): ExpoConfig => {
  const apiUrl = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:3000"
  const plugins = new Set<string>(
    (config.plugins ?? [])
      .map((entry) => (typeof entry === "string" ? entry : entry[0]))
      .filter((entry): entry is string => typeof entry === "string" && entry.length > 0),
  )
  const mergedPlugins = [...(config.plugins ?? [])]
  if (!plugins.has("expo-secure-store")) {
    mergedPlugins.push("expo-secure-store")
  }

  return {
    ...config,
    name: "ShipSwift",
    slug: "shipswift",
    scheme: "shipswift",
    version: config.version ?? "1.0.0",
    ios: {
      ...config.ios,
      bundleIdentifier: "com.shipswift.app",
      supportsTablet: true,
    },
    android: {
      ...config.android,
      package: "com.shipswift.app",
    },
    plugins: mergedPlugins,
    extra: {
      ...config.extra,
      apiUrl,
    },
  }
}
