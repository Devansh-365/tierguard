/**
 * Error codes used across all tierguard packages.
 * Every thrown error is a TierguardError with one of these codes.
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
 * Base error class used by all tierguard packages.
 *
 * Usage convention across all packages:
 *   throw new TierguardError(ErrorCode.GRANT_FROZEN, 'Grant is frozen pending review')
 *
 * Never throw plain Error objects from public APIs; always use TierguardError
 * so callers can catch and inspect the code.
 */
export class TierguardError extends Error {
  public readonly code: ErrorCode

  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'TierguardError'
    this.code = code
  }

  /** Returns true if this error was caused by another TierguardError. */
  static isTierguardError(err: unknown): err is TierguardError {
    return err instanceof TierguardError
  }
}
