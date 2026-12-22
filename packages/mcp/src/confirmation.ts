import { createHash, randomBytes } from 'node:crypto'

interface PendingAction {
  toolName: string
  argHash: string
  expiresAt: number
}

const TOKEN_TTL_MS = 5 * 60 * 1000 // 5 minutes

/**
 * Per-server two-step confirmation token store.
 * Tokens are single-use and expire after TOKEN_TTL_MS.
 * The token is bound to both the tool name and the input args hash,
 * preventing substitution attacks between calls.
 */
export class ConfirmationStore {
  private readonly tokens = new Map<string, PendingAction>()

  issue(toolName: string, args: unknown): string {
    this.gc()
    const token = randomBytes(16).toString('hex')
    const argHash = createHash('sha256').update(JSON.stringify(args)).digest('hex')
    this.tokens.set(token, { toolName, argHash, expiresAt: Date.now() + TOKEN_TTL_MS })
    return token
  }

  /**
   * Consume a token. Returns true only when:
   * - The token exists
   * - It is not expired
   * - toolName and args hash match what was issued
   * The token is deleted on first attempt regardless of outcome.
   */
  consume(token: string, toolName: string, args: unknown): boolean {
    const entry = this.tokens.get(token)
    if (!entry) return false
    this.tokens.delete(token) // single-use: delete unconditionally
    if (Date.now() > entry.expiresAt) return false
    const argHash = createHash('sha256').update(JSON.stringify(args)).digest('hex')
    return entry.toolName === toolName && entry.argHash === argHash
  }

  private gc(): void {
    const now = Date.now()
    for (const [k, v] of this.tokens) {
      if (v.expiresAt < now) this.tokens.delete(k)
    }
  }
}
