// hb-square-webhook: Square tells us when a payment completes, fails or is
// refunded. This is the ONLY thing that can mark an order paid.
//
// Setup (Square Developer dashboard > Webhooks): subscribe to payment.created,
// payment.updated and refund.updated, with the URL
//   https://<project-ref>.supabase.co/functions/v1/hb-square-webhook
// Put that exact URL in SQUARE_WEBHOOK_URL and the signature key in
// SQUARE_WEBHOOK_SIGNATURE_KEY. Requests without a valid signature are refused.

import { escapeHtml } from '../_shared/http.ts'
import { db } from '../_shared/db.ts'
import { verifySquareSignature } from '../_shared/square.ts'
import { emailOwner } from '../_shared/notify.ts'

const MAX_BODY = 256 * 1024

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method !== 'POST') return reply(405, { error: 'POST only' })

  const raw = await req.text()
  if (raw.length > MAX_BODY) return reply(413, { error: 'too large' })

  const ok = await verifySquareSignature(
    raw,
    req.headers.get('x-square-hmacsha256-signature'),
    Deno.env.get('SQUARE_WEBHOOK_URL') ?? '',
    Deno.env.get('SQUARE_WEBHOOK_SIGNATURE_KEY') ?? '',
  )
  if (!ok) return reply(401, { error: 'bad signature' })

  // deno-lint-ignore no-explicit-any
  let event: any
  try {
    event = JSON.parse(raw)
  } catch {
    return reply(400, { error: 'bad json' })
  }

  const type = String(event?.type ?? '')
  const sb = db()

  try {
    if (type === 'payment.created' || type === 'payment.updated') {
      const p = event?.data?.object?.payment ?? {}
      const orderId = typeof p.order_id === 'string' ? p.order_id : ''
      const status = String(p.status ?? '')
      if (!orderId) return reply(200, { ignored: true })

      const { data: order, error } = await sb
        .from('client_leads')
        .select('id, name, total, payment_status')
        .eq('square_order_id', orderId)
        .eq('kind', 'order')
        .maybeSingle()
      if (error) throw error
      if (!order) return reply(200, { ignored: true })

      if (status === 'COMPLETED' && order.payment_status !== 'paid' && order.payment_status !== 'refunded') {
        const paidCents = Number(p.amount_money?.amount ?? 0)
        const dueCents = Math.round(Number(order.total) * 100)
        if (paidCents < dueCents) {
          // Shouldn't happen with our own payment links; leave it for a human.
          console.warn(`Order ${order.id}: paid ${paidCents} < due ${dueCents}`)
          return reply(200, { flagged: true })
        }
        const { error: upErr } = await sb
          .from('client_leads')
          .update({ payment_status: 'paid', paid_at: new Date().toISOString() })
          .eq('id', order.id)
          .neq('payment_status', 'paid')
        if (upErr) throw upErr
        await emailOwner(
          `Order #${order.id} is paid ($${Number(order.total).toFixed(2)})`,
          `<p>${escapeHtml(order.name)} paid $${Number(order.total).toFixed(2)} by card. Order #${order.id} is ready to make.</p>`,
          `${order.name} paid $${Number(order.total).toFixed(2)} by card. Order #${order.id} is ready to make.`,
        )
      } else if ((status === 'FAILED' || status === 'CANCELED') && order.payment_status === 'pending') {
        await sb.from('client_leads').update({ payment_status: 'failed' }).eq('id', order.id).eq('payment_status', 'pending')
      }
      return reply(200, { ok: true })
    }

    if (type === 'refund.updated' || type === 'refund.created') {
      const r = event?.data?.object?.refund ?? {}
      if (r.status === 'COMPLETED' && typeof r.order_id === 'string') {
        await sb.from('client_leads').update({ payment_status: 'refunded' }).eq('square_order_id', r.order_id).eq('kind', 'order')
      }
      return reply(200, { ok: true })
    }

    return reply(200, { ignored: true })
  } catch (e) {
    console.error(e)
    // 500 makes Square retry later.
    return reply(500, { error: 'retry' })
  }
})
