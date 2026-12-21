/**
 * A server-issued challenge token for anti-tamper verification (section 3.12).
 * The browser SDK requests a challenge from the server endpoint, embeds it
 * in the signup payload, and the core verifies it has not been replayed.
 */
export interface ChallengeToken {
  readonly id: string
  readonly appId: string
  readonly token: string
  readonly expiresAt: Date
  readonly consumedAt: Date | null
  readonly createdAt: Date
}

export interface InsertChallengeTokenData {
  appId: string
  token: string
  expiresAt: Date
}
