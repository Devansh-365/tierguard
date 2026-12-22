/**
 * TwilioVerifyProvider: OTP via Twilio Verify REST API.
 *
 * API reference: https://www.twilio.com/docs/verify/api
 *
 * Send OTP:
 *   POST https://verify.twilio.com/v2/Services/{ServiceSid}/Verifications
 *   Auth: Basic (AccountSid, AuthToken)
 *   Body: To={phone}&Channel=sms
 *   Response: { sid, to, status: 'pending', ... }
 *
 * Verify OTP:
 *   POST https://verify.twilio.com/v2/Services/{ServiceSid}/VerificationCheck
 *   Auth: Basic (AccountSid, AuthToken)
 *   Body: To={phone}&Code={code}
 *   Response: { sid, to, status: 'approved'|'pending'|'canceled', ... }
 *
 * Uses global fetch only. No Twilio SDK dependency.
 *
 * API verification status: Confirmed against Twilio Verify API v2 docs.
 * @see https://www.twilio.com/docs/verify/api/verification
 * @see https://www.twilio.com/docs/verify/api/verification-check
 */
import type { OtpProvider, OtpSendResult, OtpVerifyResult } from '@freemium-guard/shared'

const BASE_URL = 'https://verify.twilio.com/v2'

export interface TwilioVerifyProviderOptions {
  /** Twilio Account SID (starts with 'AC') */
  accountSid: string
  /** Twilio Auth Token */
  authToken: string
  /** Twilio Verify Service SID (starts with 'VA') */
  serviceSid: string
  /** Channel to use for OTP delivery. Default: 'sms' */
  channel?: 'sms' | 'call' | 'whatsapp'
}

export class TwilioVerifyProvider implements OtpProvider {
  readonly name = 'twilio_verify'

  private readonly authHeader: string
  private readonly channel: string

  constructor(private readonly opts: TwilioVerifyProviderOptions) {
    this.authHeader =
      'Basic ' + Buffer.from(`${opts.accountSid}:${opts.authToken}`).toString('base64')
    this.channel = opts.channel ?? 'sms'
  }

  async sendOtp(phone: string): Promise<OtpSendResult> {
    try {
      const res = await fetch(`${BASE_URL}/Services/${this.opts.serviceSid}/Verifications`, {
        method: 'POST',
        headers: {
          Authorization: this.authHeader,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ To: phone, Channel: this.channel }).toString(),
      })

      const data = (await res.json()) as { sid?: string; status?: string; message?: string }

      if (!res.ok || !data.sid) {
        return {
          success: false,
          verificationId: '',
          error: data.message ?? `Twilio error ${res.status}`,
        }
      }

      return {
        success: data.status === 'pending',
        verificationId: data.sid,
        error: data.status !== 'pending' ? `Unexpected status: ${data.status}` : undefined,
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
    // Twilio VerificationCheck accepts both the phone number (To) and the
    // verification SID. We use the SID (verificationId) approach for consistency.
    // Note: Twilio's VerificationCheck actually requires the To (phone) field or
    // the VerificationSid. The official approach uses the phone number.
    // We store the phone in the verificationId as 'sid:phone' to support both.
    // If verificationId does not contain ':', treat it as the VerificationSid.
    const colonIdx = verificationId.indexOf(':')
    const params: Record<string, string> = { Code: code }

    if (colonIdx !== -1) {
      // Format: 'sid:phone' - use phone for the check
      params['To'] = verificationId.slice(colonIdx + 1)
    } else {
      // Legacy: just a sid - try using VerificationSid
      params['VerificationSid'] = verificationId
    }

    try {
      const res = await fetch(`${BASE_URL}/Services/${this.opts.serviceSid}/VerificationCheck`, {
        method: 'POST',
        headers: {
          Authorization: this.authHeader,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams(params).toString(),
      })

      const data = (await res.json()) as { status?: string; message?: string }

      if (!res.ok) {
        return { success: false, error: data.message ?? `Twilio error ${res.status}` }
      }

      return {
        success: data.status === 'approved',
        error: data.status !== 'approved' ? `Verification status: ${data.status}` : undefined,
      }
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'NETWORK_ERROR',
      }
    }
  }

  /**
   * Override the standard send to include the phone number in the verificationId
   * so it can be used for VerificationCheck (which requires To, not just the SID).
   */
  async sendOtpWithPhone(phone: string): Promise<OtpSendResult> {
    const result = await this.sendOtp(phone)
    if (result.success && result.verificationId) {
      return { ...result, verificationId: `${result.verificationId}:${phone}` }
    }
    return result
  }
}
