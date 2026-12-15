// Square: hosted payment links and webhook signature checks.

import { HttpError, cents, secret } from './http.ts'
import { timingSafeEqual } from './auth.ts'
import type { PricedLine } from './pricing.ts'

const SQUARE_VERSION = '2025-01-23'

function base(): string {
  return (Deno.env.get('SQUARE_ENV') || 'sandbox') === 'production'
    ? 'https://connect.squareup.com'
    : 'https://connect.squareupsandbox.com'
}

export type PaymentLinkInput = {
  orderRef: string
  lines: PricedLine[]
  discount: number
  discountLabel: string
  shipping: number
  buyer: { email?: string; phone?: string }
  address?: { line1: string; line2?: string; city: string; state: string; zip: string } | null
  redirectUrl: string
  idempotencyKey: string
}

export async function createPaymentLink(input: PaymentLinkInput): Promise<{ url: string; orderId: string; totalCents: number | null }> {
  const token = secret('SQUARE_ACCESS_TOKEN')
  const locationId = secret('SQUARE_LOCATION_ID')

  const order: Record<string, unknown> = {
    location_id: locationId,
    reference_id: input.orderRef,
    line_items: input.lines.map((l) => ({
      name: `${l.name} (${l.size})`.slice(0, 500),
      quantity: String(l.quantity),
      base_price_money: { amount: cents(l.unitPrice), currency: 'USD' },
    })),
  }
  if (input.discount > 0) {
    order.discounts = [
      { name: input.discountLabel.slice(0, 255), amount_money: { amount: cents(input.discount), currency: 'USD' }, scope: 'ORDER' },
    ]
  }
  if (input.shipping > 0) {
    // Added after discounts, so a code never takes money off shipping.
    order.service_charges = [
      { name: 'Shipping', amount_money: { amount: cents(input.shipping), currency: 'USD' }, calculation_phase: 'TOTAL_PHASE' },
    ]
  }

  const prefill: Record<string, unknown> = {}
  if (input.buyer.email) prefill.buyer_email = input.buyer.email
  const digits = (input.buyer.phone || '').replace(/\D/g, '')
  if (digits.length === 10) prefill.buyer_phone_number = `+1${digits}`
  else if (digits.length === 11 && digits.startsWith('1')) prefill.buyer_phone_number = `+${digits}`
  if (input.address) {
    prefill.buyer_address = {
      address_line_1: input.address.line1,
      address_line_2: input.address.line2 || undefined,
      locality: input.address.city,
      administrative_district_level_1: input.address.state,
      postal_code: input.address.zip,
      country: 'US',
    }
  }

  const res = await fetch(`${base()}/v2/online-checkout/payment-links`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Square-Version': SQUARE_VERSION,
    },
    body: JSON.stringify({
      idempotency_key: input.idempotencyKey,
      order,
      checkout_options: { redirect_url: input.redirectUrl, ask_for_shipping_address: false },
      pre_populated_data: prefill,
    }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data?.payment_link?.url) {
    console.error('Square payment link failed', res.status, JSON.stringify(data?.errors ?? data).slice(0, 800))
    throw new HttpError(502, 'Card payment isn’t available right now. Choose “pay later” or try again in a minute.')
  }
  const total = data?.related_resources?.orders?.[0]?.total_money?.amount
  return { url: data.payment_link.url, orderId: data.payment_link.order_id, totalCents: Number.isFinite(total) ? total : null }
}

/**
 * Square signs each webhook: base64(HMAC-SHA256(signatureKey, notificationUrl + rawBody)).
 * notificationUrl must be exactly the URL registered in the Square dashboard.
 */
export async function verifySquareSignature(
  rawBody: string,
  signatureHeader: string | null,
  notificationUrl: string,
  signatureKey: string,
): Promise<boolean> {
  if (!signatureHeader || !signatureKey || !notificationUrl) return false
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', enc.encode(signatureKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(notificationUrl + rawBody)))
  let given: Uint8Array
  try {
    given = Uint8Array.from(atob(signatureHeader.trim()), (c) => c.charCodeAt(0))
  } catch {
    return false
  }
  return timingSafeEqual(mac, given)
}
