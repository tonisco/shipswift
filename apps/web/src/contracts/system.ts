import { z } from "zod"

export const healthStatusSchema = z.object({
  status: z.literal("ok"),
  timestamp: z.string().datetime(),
})

export const healthResponseSchema = z.object({
  data: healthStatusSchema,
})

export const readinessResponseSchema = z.object({
  data: z.object({
    status: z.literal("ready"),
    database: z.literal("connected"),
    timestamp: z.string().datetime(),
  }),
})

export const helloResponseSchema = z.object({
  data: z.object({
    message: z.string().min(1),
    issuedAt: z.string().datetime(),
  }),
})

export const errorResponseSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
    requestId: z.string().uuid(),
  }),
})

export type HealthResponse = z.infer<typeof healthResponseSchema>
export type ReadinessResponse = z.infer<typeof readinessResponseSchema>
export type HelloResponse = z.infer<typeof helloResponseSchema>
export type ErrorResponse = z.infer<typeof errorResponseSchema>
