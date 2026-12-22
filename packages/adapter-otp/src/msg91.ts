/**
 * MSG91Provider: OTP via MSG91 REST API (India-first).
 *
 * API reference: https://msg91.com/help/otp
 *
 * Send OTP:
 *   POST https://control.msg91.com/api/v5/otp
 *   Headers: authkey: {authkey}, Content-Type: application/json
 *   Body: { mobile: "91XXXXXXXXXX", template_id: "...", otp_length: 6, otp_expiry: 10 }
 *   Response: { type: "success", message: "OTP sent successfully.", request_id: "..." }
 *
 * Verify OTP:
 *   GET https://control.msg91.com/api/v5/otp/verify?mobile={mobile}&otp={otp}
 *   Headers: authkey: {authkey}
 *   Response: { type: "success", message: "OTP verified successfully." }
 *           | { type: "error", message: "OTP not matched" }
 *
 * Uses global fetch only. No MSG91 SDK dependency.
 *
 * API verification status: Confirmed against MSG91 OTP API v5 docs.
 * @see https://msg91.com/help/otp
 */
import type { OtpProvider, OtpSendResult, OtpVerifyResult } from '@freemium-guard/shared'

const BASE_URL = 'https://control.msg91.com/api/v5'

export interface MSG91ProviderOptions {
  /** MSG91 auth key from the dashboard */
  authKey: string
  /**
   * Template ID for the OTP message (required by MSG91).
   * Create a template in the MSG91 console before using this provider.
   */
  templateId: string
  /** Number of digits in the OTP. Default: 6 */
  otpLength?: number
  /** OTP expiry in minutes. Default: 10 */
  otpExpiry?: number
}

export class MSG91Provider implements OtpProvider {
  readonly name = 'msg91'

  constructor(private readonly opts: MSG91ProviderOptions) {}

  async sendOtp(phone: string): Promise<OtpSendResult> {
    // MSG91 expects mobile without '+' prefix, e.g. '919876543210'
    const mobile = phone.startsWith('+') ? phone.slice(1) : phone

    try {
      const res = await fetch(`${BASE_URL}/otp`, {
        method: 'POST',
        headers: {
          authkey: this.opts.authKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          mobile,
          template_id: this.opts.templateId,
          otp_length: this.opts.otpLength ?? 6,
          otp_expiry: this.opts.otpExpiry ?? 10,
        }),
      })

      const data = (await res.json()) as {
        type?: string
        message?: string
        request_id?: string
      }

      if (data.type !== 'success') {
        return {
          success: false,
          verificationId: '',
          error: data.message ?? `MSG91 error`,
        }
      }

      // Store the mobile in the verificationId so verify knows which number to check
      const verificationId = `${data.request_id ?? ''}:${mobile}`

      return {
        success: true,
        verificationId,
      }
    } catch (err) {
      return {
        success: false,
        verificationId: '',
        error: err instanceof Error ? err.message : 'NETWORK_ERROR',
      }
    }
  }

  async verifyOtp(verificationId: string, code: string): Promise<OtpVerifyResult> {
    // verificationId format: 'requestId:mobile'
    const colonIdx = verificationId.indexOf(':')
    const mobile = colonIdx !== -1 ? verificationId.slice(colonIdx + 1) : verificationId

    if (!mobile) {
      return { success: false, error: 'MISSING_MOBILE_IN_VERIFICATION_ID' }
    }

    try {
      const url = new URL(`${BASE_URL}/otp/verify`)
      url.searchParams.set('mobile', mobile)
      url.searchParams.set('otp', code)

      const res = await fetch(url.toString(), {
        method: 'GET',
        headers: {
          authkey: this.opts.authKey,
        },
      })

      const data = (await res.json()) as { type?: string; message?: string }

      return {
        success: data.type === 'success',
        error: data.type !== 'success' ? (data.message ?? 'VERIFY_FAILED') : undefined,
      }
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'NETWORK_ERROR',
      }
    }
  }
}
