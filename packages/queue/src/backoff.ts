/**
 * Compute exponential backoff delay in milliseconds with 10% jitter.
 *
 * @param attempt - 1-based attempt number (1 = first failure).
 * @param base    - Base delay in ms (default 1000).
 * @param cap     - Maximum delay in ms before jitter (default 60000).
 */
export function backoffMs(attempt: number, base: number, cap: number): number {
  const exp = Math.min(base * 2 ** (attempt - 1), cap)
  const jitter = exp * 0.1 * Math.random()
  return exp + jitter
}
