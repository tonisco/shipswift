export interface OutboxRecord {
  readonly id: string
  readonly eventType: string
  readonly aggregateType: string
  readonly aggregateId: string
  readonly payload: unknown
}

export interface OutboxStore {
  claimPending(limit: number): Promise<readonly OutboxRecord[]>
  markProcessed(eventId: string): Promise<void>
  markFailed(eventId: string, errorMessage: string): Promise<void>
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
