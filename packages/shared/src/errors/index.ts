/**
 * Error codes used across all freemium-guard packages.
 * Every thrown error is a FreemiumGuardError with one of these codes.
 */
export enum ErrorCode {
  // Configuration errors
  CONFIG_INVALID = 'CONFIG_INVALID',
  CONFIG_MISSING_HMAC_SECRET = 'CONFIG_MISSING_HMAC_SECRET',
  CONFIG_MISSING_DATABASE_URL = 'CONFIG_MISSING_DATABASE_URL',

  // Evaluation errors
  EVALUATION_TIMEOUT = 'EVALUATION_TIMEOUT',
  EVALUATION_FAILED = 'EVALUATION_FAILED',
  EVALUATION_BURST_RATE_LIMIT = 'EVALUATION_BURST_RATE_LIMIT',

  // Database errors
  DB_TRANSACTION_FAILED = 'DB_TRANSACTION_FAILED',
  DB_MIGRATION_FAILED = 'DB_MIGRATION_FAILED',
  DB_ADVISORY_LOCK_FAILED = 'DB_ADVISORY_LOCK_FAILED',

  // Grant / credit errors
  GRANT_NOT_FOUND = 'GRANT_NOT_FOUND',
  GRANT_INSUFFICIENT_CREDITS = 'GRANT_INSUFFICIENT_CREDITS',
  GRANT_FROZEN = 'GRANT_FROZEN',
  GRANT_EXPIRED = 'GRANT_EXPIRED',
  GRANT_CLAWBACK_PARTIAL = 'GRANT_CLAWBACK_PARTIAL',
  DAILY_CAP_REACHED = 'DAILY_CAP_REACHED',

  // Cluster errors
  CLUSTER_NOT_FOUND = 'CLUSTER_NOT_FOUND',
  CLUSTER_BANNED = 'CLUSTER_BANNED',
  CLUSTER_OVERSIZED = 'CLUSTER_OVERSIZED',

  // Account errors
  ACCOUNT_NOT_FOUND = 'ACCOUNT_NOT_FOUND',
  ACCOUNT_BANNED = 'ACCOUNT_BANNED',

  // Challenge token errors
  CHALLENGE_TOKEN_INVALID = 'CHALLENGE_TOKEN_INVALID',
  CHALLENGE_TOKEN_EXPIRED = 'CHALLENGE_TOKEN_EXPIRED',
  CHALLENGE_TOKEN_REPLAYED = 'CHALLENGE_TOKEN_REPLAYED',

  // Signal errors
  SIGNAL_INVALID = 'SIGNAL_INVALID',

  // Hashing errors
  HMAC_KEY_NOT_FOUND = 'HMAC_KEY_NOT_FOUND',

  // Adapter errors
  ADAPTER_ERROR = 'ADAPTER_ERROR',

  // Queue errors
  QUEUE_ENQUEUE_FAILED = 'QUEUE_ENQUEUE_FAILED',
  QUEUE_DEQUEUE_FAILED = 'QUEUE_DEQUEUE_FAILED',

  // Generic
  UNKNOWN = 'UNKNOWN',
}

/**
 * Base error class used by all freemium-guard packages.
 *
 * Usage convention across all packages:
 *   throw new FreemiumGuardError(ErrorCode.GRANT_FROZEN, 'Grant is frozen pending review')
 *
 * Never throw plain Error objects from public APIs; always use FreemiumGuardError
 * so callers can catch and inspect the code.
 */
export class FreemiumGuardError extends Error {
  public readonly code: ErrorCode

  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'FreemiumGuardError'
    this.code = code
  }

  /** Returns true if this error was caused by another FreemiumGuardError. */
  static isFreemiumGuardError(err: unknown): err is FreemiumGuardError {
    return err instanceof FreemiumGuardError
  }
}
