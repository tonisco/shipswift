export const DEFAULT_MAX_OUTBOX_ATTEMPTS = 5
export const DEFAULT_MAX_DISPATCH_ATTEMPTS = 15

export function computeOutboxRetryDelaySeconds(
  failedAttempts: number,
  options?: { readonly disableBackoff?: boolean },
): number {
  if (options?.disableBackoff) {
    return 0
  }
  const normalized = Math.max(1, Math.floor(failedAttempts))
  const exponent = Math.min(normalized - 1, 6)
  return 30 * 2 ** exponent
}

export interface OutboxRecord {
  readonly id: string
  readonly eventType: string
  readonly aggregateType: string
  readonly aggregateId: string
  readonly payload: unknown
}

export interface FailedOutboxJobView {
  readonly id: string
  readonly eventType: string
  readonly aggregateType: string
  readonly aggregateId: string
  readonly attempts: number
  readonly failedAttempts: number
  readonly lastError: string | null
  readonly availableAt: Date
  readonly createdAt: Date
}

export interface OutboxStore {
  claimPending(
    limit: number,
    maxAttempts?: number,
    maxDispatchAttempts?: number,
  ): Promise<readonly OutboxRecord[]>
  releaseClaim(eventId: string, errorMessage?: string): Promise<void>
  markProcessed(eventId: string): Promise<void>
  markFailed(eventId: string, errorMessage: string): Promise<void>
  countActive(): Promise<number>
  countFailed(): Promise<number>
  listFailed?(input: {
    readonly limit: number
    readonly cursor?: { readonly createdAt: Date; readonly id: string } | null
  }): Promise<{
    readonly items: readonly FailedOutboxJobView[]
    readonly nextCursor: string | null
  }>
  replayFailed?(eventId: string): Promise<FailedOutboxJobView | null>
}

export interface JobMessage<TData = unknown> {
  readonly id: string
  readonly data: TData
}

export interface JobPublishOptions {
  readonly singletonKey?: string
}

export interface JobPublisher {
  publish<TData extends object>(
    queue: string,
    payload: TData,
    options?: JobPublishOptions,
  ): Promise<string | null>
}

export interface JobWorker {
  ensureQueue(queue: string): Promise<void>
  subscribe<TData>(
    queue: string,
    handler: (jobs: readonly JobMessage<TData>[]) => Promise<void>,
  ): Promise<void>
}

export interface JobLogger {
  warn(message: string, context?: Record<string, unknown>): void
  error(message: string, context?: Record<string, unknown>): void
}
