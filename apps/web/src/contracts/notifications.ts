import { z } from "zod"

export const markNotificationsReadSchema = z
  .object({
    notificationIds: z.array(z.string().uuid()).max(100).optional(),
    before: z.string().trim().min(8).optional(),
  })
  .refine(
    (data) =>
      (data.notificationIds !== undefined && data.notificationIds.length > 0) ||
      data.before !== undefined,
    {
      message: "Provide notificationIds or a before timestamp cutoff.",
      path: ["notificationIds"],
    },
  )
