export const DEFAULT_MAX_OUTBOX_ATTEMPTS = 5

export interface OutboxRecord {
  readonly id: string
  readonly eventType: string
  readonly aggregateType: string
  readonly aggregateId: string
  readonly payload: unknown
}

export interface OutboxStore {
  claimPending(limit: number, maxAttempts?: number): Promise<readonly OutboxRecord[]>
  releaseClaim(eventId: string, errorMessage?: string): Promise<void>
  markProcessed(eventId: string): Promise<void>
  markFailed(eventId: string, errorMessage: string): Promise<void>
  countActive(): Promise<number>
  countFailed(): Promise<number>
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
