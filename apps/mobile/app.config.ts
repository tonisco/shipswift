import type { ConfigContext, ExpoConfig } from "expo/config"

export default ({ config }: ConfigContext): ExpoConfig => {
  const apiUrl = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:3000"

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
    extra: {
      ...config.extra,
      apiUrl,
    },
  }
}
