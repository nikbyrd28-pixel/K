import { NextResponse } from 'next/server'
import { priceOrder, PricingError } from '@/lib/server/pricing'
import { clean, rateLimited, readJson } from '@/lib/server/notify'

/**
 * Card checkout straight to Square, with no other backend in between.
 *
 * Needs these Vercel environment variables (Project Settings > Environment
 * Variables). They are read only here, on the server, and never sent to the
 * browser:
 *   SQUARE_ACCESS_TOKEN   Square Developer > your app > Credentials
 *   SQUARE_LOCATION_ID    Square Developer > your app > Locations
 *   SQUARE_ENV            'production' (default) or 'sandbox' for testing
 *
 * Prices always come from lib/catalog.ts on the server. Whatever the browser
 * says an item costs is ignored, so a shopper can't change a price.
 */

const SITE_URL = 'https://hubsandbabydoll.com'

export async function POST(req: Request) {
  const token = process.env.SQUARE_ACCESS_TOKEN
  const locationId = process.env.SQUARE_LOCATION_ID
  if (!token || !locationId) {
    return NextResponse.json({ error: 'Card checkout is not set up yet.' }, { status: 503 })
  }

  if (rateLimited(req, 'square', 20, 10 * 60_000)) {
    return NextResponse.json({ error: 'Too many attempts. Please wait a few minutes and try again.' }, { status: 429 })
  }
  const body = await readJson(req)
  if (!body) return NextResponse.json({ error: 'Invalid order.' }, { status: 400 })

  let order
  try {
    order = await priceOrder(body.items, body.method, body.code)
  } catch (e) {
    if (e instanceof PricingError) return NextResponse.json({ error: e.message }, { status: 400 })
    throw e
  }
  const method = order.method
  // A code discounts the products only; the shipping line never gets it.
  const discountUid = 'code'
  const lineItems: {
    name: string
    quantity: string
    base_price_money: { amount: number; currency: 'USD' }
    applied_discounts?: { discount_uid: string }[]
  }[] = order.lines.map((l) => ({
    name: l.name,
    quantity: String(l.quantity),
    base_price_money: { amount: l.cents, currency: 'USD' as const },
    applied_discounts: order.code ? [{ discount_uid: discountUid }] : undefined,
  }))
  if (order.shippingCents > 0) {
    lineItems.push({ name: 'Shipping', quantity: '1', base_price_money: { amount: order.shippingCents, currency: 'USD' } })
  }

  const name = clean(body.name, 100)
  const email = clean(body.email, 200)
  const phoneDigits = clean(body.phone, 40).replace(/\D/g, '')
  const notes = clean(body.notes, 500)
  const a = (body.address && typeof body.address === 'object' ? body.address : {}) as Record<string, unknown>

  const note = [`Customer: ${name}`, `Phone: ${clean(body.phone, 40)}`, `Fulfillment: ${method}`, notes && `Notes: ${notes}`]
    .filter(Boolean)
    .join(' | ')
    .slice(0, 500)

  const prePopulated: Record<string, unknown> = {}
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) prePopulated.buyer_email = email
  // Square wants E.164; US numbers only here.
  if (phoneDigits.length === 10) prePopulated.buyer_phone_number = `+1${phoneDigits}`
  else if (phoneDigits.length === 11 && phoneDigits.startsWith('1')) prePopulated.buyer_phone_number = `+${phoneDigits}`
  if (method === 'Ship to me' && clean(a.line1, 200)) {
    prePopulated.buyer_address = {
      address_line_1: clean(a.line1, 200),
      address_line_2: clean(a.line2, 200) || undefined,
      locality: clean(a.city, 100),
      administrative_district_level_1: clean(a.state, 50),
      postal_code: clean(a.zip, 20),
      country: 'US',
    }
  }

  const host = process.env.SQUARE_ENV === 'sandbox' ? 'https://connect.squareupsandbox.com' : 'https://connect.squareup.com'
  try {
    const res = await fetch(`${host}/v2/online-checkout/payment-links`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Square-Version': '2025-01-23',
      },
      body: JSON.stringify({
        idempotency_key: crypto.randomUUID(),
        order: {
          location_id: locationId,
          line_items: lineItems,
          discounts: order.code
            ? [{ uid: discountUid, name: `Code ${order.code}`, percentage: String(order.percentOff), scope: 'LINE_ITEM' }]
            : undefined,
          metadata: { fulfillment: method, ...(order.code ? { code: order.code } : {}) },
        },
        checkout_options: {
          redirect_url: `${SITE_URL}/checkout?paid=1`,
          ask_for_shipping_address: method === 'Ship to me',
          merchant_support_email: 'hubsbabydoll@gmail.com',
        },
        pre_populated_data: Object.keys(prePopulated).length ? prePopulated : undefined,
        payment_note: note,
      }),
      signal: AbortSignal.timeout(15000),
    })
    const data = await res.json().catch(() => ({}))
    const url = data?.payment_link?.url
    if (!res.ok || typeof url !== 'string') {
      console.error('Square payment link failed', res.status, JSON.stringify(data?.errors ?? data).slice(0, 500))
      return NextResponse.json({ error: 'Card checkout isn’t available right now.' }, { status: 502 })
    }
    return NextResponse.json({ url })
  } catch (e) {
    console.error('Square request error', e)
    return NextResponse.json({ error: 'Card checkout isn’t available right now.' }, { status: 502 })
  }
}
