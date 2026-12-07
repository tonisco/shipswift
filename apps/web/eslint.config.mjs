import vitest from "@vitest/eslint-plugin"
import { defineConfig, globalIgnores } from "eslint/config"
import nextVitals from "eslint-config-next/core-web-vitals"
import nextTs from "eslint-config-next/typescript"
import eslintConfigPrettier from "eslint-config-prettier/flat"
import jsxA11y from "eslint-plugin-jsx-a11y"
import playwright from "eslint-plugin-playwright"
import simpleImportSort from "eslint-plugin-simple-import-sort"

const restrictedSdks = [
  { group: ["next", "next/*"], message: "Domain/application layers must not import Next.js." },
  {
    group: ["react", "react-dom", "react/*"],
    message: "Domain/application layers must not import React.",
  },
  {
    group: ["@prisma/*", "prisma", "@/generated/prisma/*", "**/generated/prisma/**"],
    message: "Prisma must stay inside infrastructure adapters.",
  },
  { group: ["pg", "pg-boss"], message: "Database and queue SDKs must stay inside infrastructure." },
  {
    group: ["resend", "stripe", "@aws-sdk/*", "@sentry/*"],
    message: "External provider SDKs must stay inside infrastructure adapters.",
  },
  {
    group: ["better-auth", "better-auth/*", "@better-auth/*"],
    message: "Auth SDKs must stay inside auth modules.",
  },
]

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["**/*.{js,jsx,mjs,ts,tsx,mts,cts}"],
    plugins: {
      "simple-import-sort": simpleImportSort,
    },
    rules: {
      ...jsxA11y.flatConfigs.recommended.rules,
      "jsx-a11y/alt-text": [
        "error",
        {
          elements: ["img"],
          img: ["Image"],
        },
      ],
      "simple-import-sort/imports": "error",
      "simple-import-sort/exports": "error",
      "import/first": "error",
      "import/newline-after-import": "error",
      "import/no-duplicates": "error",
    },
  },
  {
    files: ["**/*.{ts,tsx,mts,cts}"],
    rules: {
      "@typescript-eslint/consistent-type-imports": [
        "warn",
        { prefer: "type-imports", fixStyle: "inline-type-imports" },
      ],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-explicit-any": "error",
      eqeqeq: ["error", "always", { null: "ignore" }],
      "prefer-const": "error",
      "no-console": ["warn", { allow: ["warn", "error"] }],
    },
  },
  // DDD Boundary: Domain layer must be pure (no frameworks, SDKs, or outer layers)
  {
    files: ["src/server/modules/*/domain/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ...restrictedSdks,
            {
              group: [
                "../application/*",
                "../infrastructure/*",
                "@/server/modules/*/application/*",
                "@/server/modules/*/infrastructure/*",
                "@/server/infrastructure/*",
                "@/server/composition/*",
                "@/server/auth/*",
              ],
              message:
                "Domain code cannot depend on application, infrastructure, composition, or auth layers.",
            },
          ],
        },
      ],
    },
  },
  // DDD Boundary: Application layer depends only on domain & ports (no SDKs or infrastructure adapters)
  {
    files: ["src/server/modules/*/application/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ...restrictedSdks,
            {
              group: [
                "../infrastructure/*",
                "@/server/modules/*/infrastructure/*",
                "@/server/infrastructure/*",
                "@/server/composition/*",
              ],
              message:
                "Application use cases depend on ports, not concrete infrastructure adapters or composition.",
            },
          ],
        },
      ],
    },
  },
  // DDD Boundary: Jobs orchestration depends only on job ports (no queue/DB SDKs or concrete adapters)
  {
    files: ["src/server/jobs/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ...restrictedSdks,
            {
              group: [
                "../infrastructure/*",
                "@/server/infrastructure/*",
                "@/server/modules/*/infrastructure/*",
                "@/server/composition/*",
              ],
              message:
                "Job orchestrators depend on job ports, not concrete pg/pg-boss/infrastructure adapters.",
            },
          ],
        },
      ],
    },
  },
  // Presentation & API routes should call use cases/composition, never provider/DB SDKs directly
  {
    files: ["src/app/**/*.{ts,tsx}", "src/components/**/*.{ts,tsx}"],
    ignores: ["src/app/api/auth/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@prisma/*", "prisma", "@/generated/prisma/*", "**/generated/prisma/**"],
              message: "Use server composition/use cases instead of Prisma in routes or UI.",
            },
            {
              group: ["pg", "pg-boss"],
              message: "Use server composition/use cases instead of pg/pg-boss in routes or UI.",
            },
            {
              group: ["resend", "stripe", "@aws-sdk/*", "@sentry/*"],
              message: "Provider SDKs must only be imported inside infrastructure adapters.",
            },
            {
              group: ["better-auth", "better-auth/*", "@better-auth/*"],
              message: "Better Auth client SDK must stay inside src/lib/auth-client.ts.",
            },
            {
              group: ["@/server/modules/*/infrastructure/*", "@/server/infrastructure/*"],
              message: "Import use cases or composition root instead of infrastructure internals.",
            },
          ],
        },
      ],
    },
  },
  {
    ...vitest.configs.recommended,
    files: [
      "tests/unit/**/*.{ts,tsx}",
      "tests/integration/**/*.{ts,tsx}",
      "src/**/*.test.{ts,tsx}",
    ],
  },
  {
    ...playwright.configs["flat/recommended"],
    files: ["tests/e2e/**/*.{ts,tsx}"],
  },
  eslintConfigPrettier,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "dist-worker/**",
    "src/generated/**",
    "next-env.d.ts",
  ]),
])

export default eslintConfig
