export class DomainError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    statusCode = 400,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export class AuthorizationError extends DomainError {
  constructor(message: string, code = 'UNAUTHORIZED', details?: Record<string, unknown>) {
    super(code, message, 403, details);
    this.name = 'AuthorizationError';
  }
}

export class RateLimitError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('RATE_LIMIT_EXCEEDED', message, 429, details);
    this.name = 'RateLimitError';
  }
}

export class ValidationError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('VALIDATION_ERROR', message, 400, details);
    this.name = 'ValidationError';
  }
}

export class ConflictError extends DomainError {
  constructor(
    message: string,
    code = 'CONFLICT',
    details?: Record<string, unknown>,
  ) {
    super(code, message, 409, details);
    this.name = 'ConflictError';
  }
}

export class NotFoundError extends DomainError {
  constructor(
    message: string,
    code = 'NOT_FOUND',
    details?: Record<string, unknown>,
  ) {
    super(code, message, 404, details);
    this.name = 'NotFoundError';
  }
}
