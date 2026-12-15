// hb-order: the only way an order gets into the database.
//
// Request (from /checkout):
//   POST {
//     items: [{ id, quantity }],            // ids from lib/cart.ts; no prices
//     code?: string,
//     customer: { name, email?, phone },
//     method: 'Ship to me' | 'Local pickup' | 'Local delivery' | 'Pick up at an event',
//     address?: { line1, line2?, city, state?, zip } | null,
//     notes?: string,
//     gift?: { isGift: boolean, message?: string },
//     optin?: { email: boolean, sms: boolean },
//     pay: 'square' | 'later'
//   }
// Response: { ok, orderId, subtotal, discount, shipping, total, url? }
//   `url` is the Square checkout page when pay = 'square'.
//
// Every amount is computed here from hb_products and hb_discounts.

import { HttpError, clientIp, escapeHtml, isEmail, json, money, serve, str } from '../_shared/http.ts'
import { CLIENT, db, throttle } from '../_shared/db.ts'
import { FULFILLMENT, type Fulfillment, checkCode, loadProducts, priceCart, shippingFor } from '../_shared/pricing.ts'
import { createPaymentLink } from '../_shared/square.ts'
import { emailOwner } from '../_shared/notify.ts'

// Exactly the wording shown next to the checkbox on /checkout. Keep in sync.
const SMS_DISCLOSURE =
  'Text me drop alerts and restocks from Hubs & Babydoll. By checking this box, I agree to receive ' +
  'recurring automated marketing texts at the phone number I provided. Msg & data rates may apply. ' +
  'Consent is not a condition of purchase. Text STOP to cancel, HELP for help. Message frequency varies.'

const SITE_URL = (Deno.env.get('SITE_URL') || 'https://hubsandbabydoll.com').replace(/\/$/, '')

function readAddress(a: unknown) {
  const o = (a ?? {}) as Record<string, unknown>
  const address = {
    line1: str(o.line1, 120),
    line2: str(o.line2, 120),
    city: str(o.city, 80),
    state: str(o.state, 40),
    zip: str(o.zip, 10),
  }
  if (!address.line1 || !address.city || !address.zip) throw new HttpError(400, 'Please enter your shipping address.')
  if (!/^\d{5}(-\d{4})?$/.test(address.zip)) throw new HttpError(400, 'Please check the ZIP code.')
  return address
}

serve(async (req, body) => {
  const ip = clientIp(req)
  await throttle('order', ip, 8, 600)

  // ---- who and how
  const c = (body.customer ?? {}) as Record<string, unknown>
  const name = str(c.name, 120)
  const email = str(c.email, 254)
  const phone = str(c.phone, 30)
  if (name.length < 2) throw new HttpError(400, 'Please enter your name.')
  if (phone.replace(/\D/g, '').length < 10) throw new HttpError(400, 'Please enter a valid phone number.')
  if (email && !isEmail(email)) throw new HttpError(400, 'Please check your email address.')

  const method = str(body.method, 40) as Fulfillment
  if (!FULFILLMENT.includes(method)) throw new HttpError(400, 'Choose how you’d like to get your order.')
  const address = method === 'Ship to me' ? readAddress(body.address) : null

  const pay = body.pay === 'square' ? 'square' : body.pay === 'later' ? 'later' : null
  if (!pay) throw new HttpError(400, 'Choose how you’d like to pay.')

  const notes = str(body.notes, 1000)
  const isGift = body.gift?.isGift === true
  const giftMessage = isGift ? str(body.gift?.message, 300) : ''

  // ---- price it
  const products = await loadProducts()
  const { lines, subtotal } = priceCart(body.items, products)

  let discount = 0
  let code = ''
  let discountLabel = ''
  const rawCode = str(body.code, 40)
  if (rawCode) {
    const check = await checkCode(rawCode, subtotal)
    if (!check.valid) throw new HttpError(409, check.message)
    discount = check.discount
    code = check.code
    discountLabel = `Code ${check.code} (${check.label})`
  }

  const shipping = shippingFor(method)
  const total = money(Math.max(0, subtotal - discount + shipping))

  // ---- claim the code before anything is created
  const sb = db()
  if (code) {
    const { data: claimed, error } = await sb.rpc('hb_claim_discount', { p_code: code })
    if (error) throw error
    if (!claimed) throw new HttpError(409, 'That code has already been used.')
  }
  const release = async () => {
    if (code) await sb.rpc('hb_release_discount', { p_code: code })
  }

  try {
    const ref = `HB-${crypto.randomUUID().slice(0, 8).toUpperCase()}`

    // ---- card payment link (created first, so a failure leaves no order behind)
    let payUrl: string | undefined
    let squareOrderId: string | null = null
    if (pay === 'square') {
      const link = await createPaymentLink({
        orderRef: ref,
        lines,
        discount,
        discountLabel: discountLabel || 'Discount',
        shipping,
        buyer: { email: email || undefined, phone },
        address,
        redirectUrl: `${SITE_URL}/checkout?paid=1&ref=${encodeURIComponent(ref)}`,
        idempotencyKey: `hb-${ref}`,
      })
      if (link.totalCents !== null && link.totalCents !== Math.round(total * 100)) {
        console.warn(`Square total ${link.totalCents} differs from ours ${Math.round(total * 100)} for ${ref}`)
      }
      payUrl = link.url
      squareOrderId = link.orderId
    }

    // ---- record it
    const shipTo = address
      ? `${address.line1}${address.line2 ? ', ' + address.line2 : ''}, ${address.city}, ${address.state} ${address.zip}`.trim()
      : method
    const itemCount = lines.reduce((n, l) => n + l.quantity, 0)
    const payLabel = pay === 'square' ? 'Card via Square (awaiting payment)' : 'Pay on confirmation'
    const itemText = lines.map((l) => `- ${l.name} (${l.size}) x ${l.quantity}  ($${l.lineTotal.toFixed(2)})`).join('\n')
    const message =
      `NEW ORDER ${ref}, hubsandbabydoll.com\n\n${itemText}\n\n` +
      `Subtotal: $${subtotal.toFixed(2)}\n` +
      (discount > 0 ? `${discountLabel}: -$${discount.toFixed(2)}\n` : '') +
      (shipping > 0 ? `Shipping: $${shipping.toFixed(2)}\n` : '') +
      `Total: $${total.toFixed(2)}\n` +
      `Payment: ${payLabel}\nFulfillment: ${method}\n` +
      (address ? `Ship to: ${shipTo}\n` : '') +
      (isGift ? `GIFT${giftMessage ? `, card message: "${giftMessage}"` : ''}\n` : '') +
      (notes ? `Notes: ${notes}\n` : '')

    const { data: row, error: insErr } = await sb
      .from('client_leads')
      .insert({
        client: CLIENT,
        kind: 'order',
        name,
        phone,
        email: email || null,
        service: `Order ${ref} · ${itemCount} item${itemCount === 1 ? '' : 's'} · $${total.toFixed(2)}${code ? ` · ${code}` : ''} · ${pay === 'square' ? 'Card' : 'Pay later'}`,
        pickup: shipTo,
        message,
        order_items: lines,
        subtotal,
        discount,
        shipping,
        total,
        code: code || null,
        payment_method: pay,
        payment_status: pay === 'square' ? 'pending' : 'unpaid',
        square_order_id: squareOrderId,
      })
      .select('id')
      .single()
    if (insErr) throw insErr

    // ---- consent record (never blocks the order)
    const wantsEmail = body.optin?.email === true && !!email
    const wantsSms = body.optin?.sms === true
    if (wantsEmail || wantsSms) {
      const { error } = await sb.from('hb_optins').insert({
        email: email || null,
        phone: wantsSms ? phone : null,
        email_opt_in: wantsEmail,
        sms_opt_in: wantsSms,
        sms_consent_disclosure: wantsSms ? SMS_DISCLOSURE : null,
        source: 'checkout_form',
        ip,
      })
      if (error) console.error('optin insert failed', error)
    }

    // ---- tell the owner (built from server data only, escaped)
    const htmlLines = lines
      .map((l) => `<li>${escapeHtml(l.name)} (${escapeHtml(l.size)}) × ${l.quantity}: $${l.lineTotal.toFixed(2)}</li>`)
      .join('')
    await emailOwner(
      `New order ${ref}: $${total.toFixed(2)} from ${name}`,
      `<h2>New order ${escapeHtml(ref)}</h2><ul>${htmlLines}</ul>` +
        `<p>Subtotal $${subtotal.toFixed(2)}${discount > 0 ? `<br>${escapeHtml(discountLabel)}: -$${discount.toFixed(2)}` : ''}` +
        `${shipping > 0 ? `<br>Shipping $${shipping.toFixed(2)}` : ''}<br><strong>Total $${total.toFixed(2)}</strong></p>` +
        `<p>${escapeHtml(name)}<br>${escapeHtml(phone)}${email ? `<br>${escapeHtml(email)}` : ''}</p>` +
        `<p>${escapeHtml(method)}${address ? `<br>${escapeHtml(shipTo)}` : ''}<br>Payment: ${escapeHtml(payLabel)}</p>` +
        (isGift ? `<p>Gift${giftMessage ? `, card message: “${escapeHtml(giftMessage)}”` : ''}</p>` : '') +
        (notes ? `<p>Notes: ${escapeHtml(notes)}</p>` : ''),
      message,
    )

    return json({ ok: true, orderId: row.id, ref, subtotal, discount, shipping, total, url: payUrl })
  } catch (e) {
    await release()
    throw e
  }
})
