/**
 * Thin fetch wrapper for the Razorpay REST API.
 *
 * API base: https://api.razorpay.com/v1
 * Auth: HTTP Basic (key_id, key_secret)
 *
 * Uses global fetch (Node 26 / Edge runtimes). No Razorpay SDK dependency.
 */

const BASE_URL = 'https://api.razorpay.com/v1'

export interface RazorpayClientOptions {
  keyId: string
  keySecret: string
}

export interface RazorpayOrder {
  id: string
  entity: string
  amount: number
  currency: string
  status: string
  receipt: string | null
  created_at: number
}

export interface RazorpayPayment {
  id: string
  entity: string
  amount: number
  currency: string
  status: string
  method: string
  /** Present for card payments; null otherwise */
  card_id: string | null
}

export interface RazorpayCard {
  id: string
  entity: string
  name: string | null
  network: string | null
  issuer: string | null
  international: boolean | null
  emi: boolean | null
  sub_type: string | null
}

export interface RazorpayRefund {
  id: string
  entity: string
  amount: number
  currency: string
  payment_id: string
  status: string
}

export class RazorpayClient {
  private readonly authHeader: string

  constructor(private readonly opts: RazorpayClientOptions) {
    this.authHeader = 'Basic ' + Buffer.from(`${opts.keyId}:${opts.keySecret}`).toString('base64')
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        Authorization: this.authHeader,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })

    const text = await res.text()
    let data: unknown
    try {
      data = JSON.parse(text)
    } catch {
      throw new Error(`Razorpay API: unexpected response (status ${res.status})`)
    }

    if (!res.ok) {
      const err = (data as { error?: { description?: string } }).error
      throw new Error(`Razorpay API error ${res.status}: ${err?.description ?? text}`)
    }

    return data as T
  }

  /**
   * Create an order.
   * @see https://razorpay.com/docs/api/orders/
   */
  createOrder(params: {
    amount: number
    currency: string
    receipt: string
  }): Promise<RazorpayOrder> {
    return this.request<RazorpayOrder>('POST', '/orders', params)
  }

  /**
   * Fetch a payment by ID.
   * @see https://razorpay.com/docs/api/payments/fetch-by-id/
   */
  fetchPayment(paymentId: string): Promise<RazorpayPayment> {
    return this.request<RazorpayPayment>('GET', `/payments/${paymentId}`)
  }

  /**
   * Fetch card details by card ID.
   * Returns the card object associated with a payment.
   * @see https://razorpay.com/docs/api/payments/fetch-card-details/
   */
  fetchCard(cardId: string): Promise<RazorpayCard> {
    return this.request<RazorpayCard>('GET', `/cards/${cardId}`)
  }

  /**
   * Refund a payment.
   * Amount is in the smallest currency unit (paise for INR).
   * @see https://razorpay.com/docs/api/refunds/create-instant-refund/
   */
  refundPayment(paymentId: string, amount: number): Promise<RazorpayRefund> {
    return this.request<RazorpayRefund>('POST', `/payments/${paymentId}/refund`, { amount })
  }
}
