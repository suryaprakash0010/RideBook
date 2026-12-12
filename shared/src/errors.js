export class AppError extends Error {
  constructor(message, statusCode = 500, code = 'INTERNAL_ERROR', details = null) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }
}

export class ValidationError extends AppError {
  constructor(message, details = null) {
    super(message, 400, 'VALIDATION_ERROR', details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Unauthorized') {
    super(message, 401, 'UNAUTHORIZED');
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Forbidden') {
    super(message, 403, 'FORBIDDEN');
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super(message, 404, 'NOT_FOUND');
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Conflict detected', details = null) {
    super(message, 409, 'CONFLICT', details);
  }
}

export class TooManyRequestsError extends AppError {
  constructor(message = 'Too many requests', retryAfterSec = 60) {
    super(message, 429, 'RATE_LIMIT_EXCEEDED', { retryAfterSec });
  }
}

export function createErrorHandler(logger) {
  return (err, req, res, _next) => {
    if (err?.name === 'ZodError') {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Input validation failed',
        details: err.errors,
      });
    }

    const statusCode = err instanceof AppError ? err.statusCode : 500;
    const code = err instanceof AppError ? err.code : 'INTERNAL_ERROR';

    if (statusCode >= 500) {
      logger.error({ err, path: req.originalUrl, method: req.method }, 'Unhandled server error');
    } else {
      logger.warn({ code, message: err.message, path: req.originalUrl }, 'Handled client error');
    }

    if (statusCode === 429 && err.details?.retryAfterSec) {
      res.setHeader('Retry-After', String(err.details.retryAfterSec));
    }

    return res.status(statusCode).json({
      error: code,
      message: err.message || 'Unexpected error',
      ...(err.details ? { details: err.details } : {}),
    });
  };
}
