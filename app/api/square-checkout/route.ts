import { NextResponse } from 'next/server'
import { CATALOG } from '@/lib/catalog'
import { cartItemId } from '@/lib/cart'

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

const SHIPPING_FLAT = 12
const SITE_URL = 'https://hubsandbabydoll.com'
const FULFILLMENT = ['Ship to me', 'Local pickup', 'Local delivery', 'Pick up at an event'] as const
type Fulfillment = (typeof FULFILLMENT)[number]

// Every sellable cart line id, mapped to its server-side name and price.
const PRICE_LIST = new Map<string, { name: string; cents: number }>()
for (const item of CATALOG) {
  for (const s of item.sizes) {
    if (s.soldOut) continue
    PRICE_LIST.set(cartItemId(item.handle, s.size), {
      name: `${item.name} (${s.size})`,
      cents: Math.round(s.price * 100),
    })
  }
}

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export async function POST(req: Request) {
  const token = process.env.SQUARE_ACCESS_TOKEN
  const locationId = process.env.SQUARE_LOCATION_ID
  if (!token || !locationId) {
    return NextResponse.json({ error: 'Card checkout is not set up yet.' }, { status: 503 })
  }

  let body: Record<string, unknown>
  try {
    const text = await req.text()
    if (text.length > 20_000) throw new Error('too large')
    body = JSON.parse(text)
  } catch {
    return NextResponse.json({ error: 'Invalid order.' }, { status: 400 })
  }

  const rawItems = Array.isArray(body.items) ? body.items.slice(0, 50) : []
  const lineItems: { name: string; quantity: string; base_price_money: { amount: number; currency: 'USD' } }[] = []
  for (const raw of rawItems) {
    const id = clean((raw as { id?: unknown })?.id, 200)
    const qty = Math.floor(Number((raw as { quantity?: unknown })?.quantity))
    const product = PRICE_LIST.get(id)
    if (!product || !Number.isFinite(qty) || qty < 1 || qty > 20) {
      return NextResponse.json(
        { error: 'One of the items in your cart is no longer available. Please remove it and add it again.' },
        { status: 400 },
      )
    }
    lineItems.push({ name: product.name, quantity: String(qty), base_price_money: { amount: product.cents, currency: 'USD' } })
  }
  if (lineItems.length === 0) return NextResponse.json({ error: 'Your cart is empty.' }, { status: 400 })

  const method = (FULFILLMENT as readonly string[]).includes(clean(body.method, 40))
    ? (clean(body.method, 40) as Fulfillment)
    : 'Ship to me'
  if (method === 'Ship to me') {
    lineItems.push({ name: 'Shipping', quantity: '1', base_price_money: { amount: SHIPPING_FLAT * 100, currency: 'USD' } })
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
        order: { location_id: locationId, line_items: lineItems, metadata: { fulfillment: method } },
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
