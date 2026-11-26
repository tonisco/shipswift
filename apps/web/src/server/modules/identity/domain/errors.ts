export class DomainError extends Error {
  readonly code: string
  readonly httpStatus: number
  readonly fieldErrors?: Record<string, string[]>

  constructor(options: {
    readonly code: string
    readonly httpStatus: number
    readonly message: string
    readonly fieldErrors?: Record<string, string[]>
  }) {
    super(options.message)
    this.name = "DomainError"
    this.code = options.code
    this.httpStatus = options.httpStatus
    this.fieldErrors = options.fieldErrors
  }
}

export class UnauthenticatedError extends DomainError {
  constructor(message = "Authentication is required.", code = "unauthenticated") {
    super({ code, httpStatus: 401, message })
    this.name = "UnauthenticatedError"
  }
}

export class AuthorizationError extends DomainError {
  constructor(message = "You do not have permission to perform this action.", code = "forbidden") {
    super({ code, httpStatus: 403, message })
    this.name = "AuthorizationError"
  }
}

export class NotFoundError extends DomainError {
  constructor(message = "Requested resource was not found.", code = "not_found") {
    super({ code, httpStatus: 404, message })
    this.name = "NotFoundError"
  }
}

export class ConflictError extends DomainError {
  constructor(message: string, code = "conflict") {
    super({ code, httpStatus: 409, message })
    this.name = "ConflictError"
  }
}

export class ValidationError extends DomainError {
  constructor(message: string, fieldErrors?: Record<string, string[]>) {
    super({ code: "validation_error", httpStatus: 422, message, fieldErrors })
    this.name = "ValidationError"
  }
}

export class RateLimitError extends DomainError {
  constructor(message = "Too many requests. Please try again later.") {
    super({ code: "rate_limited", httpStatus: 429, message })
    this.name = "RateLimitError"
  }
}
