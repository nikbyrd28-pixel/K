import { NextResponse } from 'next/server'
import { priceOrder, PricingError, dollars } from '@/lib/server/pricing'
import { clean, emailConfigured, isEmail, rateLimited, readJson, sendEmail, SHOP_EMAIL } from '@/lib/server/notify'

/**
 * "Pay in Person" orders: priced on the server, emailed to the shop, and a
 * confirmation emailed to the customer when they gave an email address.
 * Returns 503 when email isn't set up, so checkout offers its email fallback.
 */
export async function POST(req: Request) {
  if (!emailConfigured()) return NextResponse.json({ error: 'Ordering is not set up yet.' }, { status: 503 })
  if (rateLimited(req, 'order', 8, 10 * 60_000)) {
    return NextResponse.json({ error: 'Too many orders from this connection. Please wait a few minutes.' }, { status: 429 })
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

  const name = clean(body.name, 100)
  const phone = clean(body.phone, 40)
  const email = clean(body.email, 200)
  if (name.length < 2) return NextResponse.json({ error: 'Please enter your name.' }, { status: 400 })
  if (phone.replace(/\D/g, '').length < 10) return NextResponse.json({ error: 'Please enter a valid phone number.' }, { status: 400 })

  const a = (body.address && typeof body.address === 'object' ? body.address : {}) as Record<string, unknown>
  const shipTo =
    order.method === 'Ship to me'
      ? [clean(a.line1, 200), clean(a.line2, 200), clean(a.city, 100), `${clean(a.state, 50)} ${clean(a.zip, 20)}`.trim()]
          .filter(Boolean)
          .join(', ')
      : ''
  if (order.method === 'Ship to me' && (!clean(a.line1, 200) || !clean(a.city, 100) || !clean(a.zip, 20))) {
    return NextResponse.json({ error: 'Please enter your shipping address.' }, { status: 400 })
  }

  const notes = clean(body.notes, 1000)
  const gift = body.gift === true
  const giftMessage = clean(body.giftMessage, 500)
  const emailOptIn = body.emailOptIn === true && isEmail(email)
  const smsOptIn = body.smsOptIn === true
  const smsDisclosure = clean(body.smsDisclosure, 1000)
  const when = new Date().toLocaleString('en-US', { timeZone: 'America/New_York' })

  const itemsText = order.lines.map((l) => `- ${l.name} x ${l.quantity}  (${dollars(l.cents * l.quantity)})`).join('\n')
  const totals =
    `Subtotal: ${dollars(order.subtotalCents)}\n` +
    (order.code ? `Code ${order.code} (${order.percentOff}% off): -${dollars(order.discountCents)}\n` : '') +
    (order.shippingCents ? `Shipping: ${dollars(order.shippingCents)}\n` : '') +
    `Total: ${dollars(order.totalCents)}`

  const shopText =
    `NEW ORDER (pay in person) — hubsandbabydoll.com\n${when} ET\n\n` +
    `Name: ${name}\nPhone: ${phone}\n` +
    (email ? `Email: ${email}\n` : '') +
    `\n${itemsText}\n\n${totals}\n\n` +
    `Fulfillment: ${order.method}\n` +
    (shipTo ? `Ship to: ${shipTo}\n` : '') +
    (gift ? `GIFT${giftMessage ? ` — message: "${giftMessage}"` : ''}\n` : '') +
    (notes ? `Notes: ${notes}\n` : '') +
    `\nPayment: not collected yet. Contact the customer to confirm and take payment.\n` +
    (emailOptIn ? `\nMarketing: opted in to email.\n` : '') +
    (smsOptIn ? `\nMarketing: opted in to texts at ${phone} on ${when} ET. Disclosure shown:\n"${smsDisclosure}"\n` : '')

  try {
    await sendEmail({ to: SHOP_EMAIL, subject: `New order — ${dollars(order.totalCents)} from ${name}`, text: shopText, replyTo: email })
  } catch {
    return NextResponse.json({ error: 'We couldn’t place your order online right now.' }, { status: 502 })
  }

  if (isEmail(email)) {
    const customerText =
      `Hi ${name.split(' ')[0]},\n\nThank you for your order with Hubs & Babydoll! We've received it and will ` +
      `contact you at ${phone} to confirm your total and arrange payment.\n\n${itemsText}\n\n${totals}\n\n` +
      `Fulfillment: ${order.method}${shipTo ? `\nShip to: ${shipTo}` : ''}\n\n` +
      `Questions? Just reply to this email.\n\nWith care,\nHubs & Babydoll`
    // A failed confirmation must not fail the order; the shop already has it.
    await sendEmail({ to: email, subject: 'We received your Hubs & Babydoll order', text: customerText, replyTo: SHOP_EMAIL }).catch(() => {})
  }

  return NextResponse.json({ ok: true, total: order.totalCents / 100 })
}
