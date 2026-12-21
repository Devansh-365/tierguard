/**
 * Result of sending an OTP verification code.
 */
export interface OtpSendResult {
  readonly success: boolean
  readonly verificationId: string
  readonly error?: string
}

/**
 * Result of verifying an OTP code.
 */
export interface OtpVerifyResult {
  readonly success: boolean
  readonly error?: string
}

/**
 * Pluggable OTP provider interface (UD9).
 * Reference implementations: Twilio Verify, MSG91 (India).
 */
export interface OtpProvider {
  readonly name: string

  /**
   * Send a one-time password to the given phone number.
   * Phone must be in E.164 format (e.g. +919876543210).
   */
  sendOtp(phone: string): Promise<OtpSendResult>

  /**
   * Verify the code the user entered against the verificationId.
   */
  verifyOtp(verificationId: string, code: string): Promise<OtpVerifyResult>
}
