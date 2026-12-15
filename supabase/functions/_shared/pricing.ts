// Server-side pricing. The browser only says WHAT is in the cart
// ({ id, quantity }); every price, discount and total is worked out here from
// hb_products and hb_discounts, so a tampered cart can't change what is charged.

import { HttpError, money } from './http.ts'
import { db } from './db.ts'

export type ProductRow = {
  handle: string
  name: string
  image: string
  active: boolean
  sizes: Array<{ size: string; price: number; soldOut?: boolean }>
}

export type PricedLine = {
  handle: string
  name: string
  size: string
  unitPrice: number
  quantity: number
  lineTotal: number
  image: string
}

export type CodeCheck =
  | { valid: true; code: string; discount: number; label: string; kind: 'percent' | 'amount'; value: number }
  | { valid: false; message: string }

export const MAX_LINES = 30
export const MAX_QTY = 20

/** Delivery options the checkout offers, and what each costs. */
export const FULFILLMENT = ['Ship to me', 'Local pickup', 'Local delivery', 'Pick up at an event'] as const
export type Fulfillment = (typeof FULFILLMENT)[number]

export function shippingFor(method: Fulfillment, flat = Number(Deno.env.get('SHIPPING_FLAT') ?? 12)): number {
  return method === 'Ship to me' ? money(Number.isFinite(flat) && flat >= 0 ? flat : 12) : 0
}

export async function loadProducts(): Promise<ProductRow[]> {
  const { data, error } = await db().from('hb_products').select('handle, name, image, active, sizes')
  if (error) throw error
  return (data ?? []) as ProductRow[]
}

/**
 * Cart ids look like hb-<handle>-<size label> (lib/cart.ts on the site).
 * Handles contain hyphens, so match the longest known handle.
 */
export function resolveCartId(id: string, products: ProductRow[]): { product: ProductRow; size: string } | null {
  if (typeof id !== 'string' || !id.startsWith('hb-') || id.length > 200) return null
  const rest = id.slice(3)
  let best: ProductRow | null = null
  for (const p of products) {
    if (rest.startsWith(p.handle + '-') && (!best || p.handle.length > best.handle.length)) best = p
  }
  if (!best) return null
  return { product: best, size: rest.slice(best.handle.length + 1) }
}

export function priceCart(items: unknown, products: ProductRow[]): { lines: PricedLine[]; subtotal: number } {
  if (!Array.isArray(items) || items.length === 0) throw new HttpError(400, 'Your cart is empty.')
  if (items.length > MAX_LINES) throw new HttpError(400, 'That’s too many different items for one order.')

  const merged = new Map<string, PricedLine>()
  for (const raw of items) {
    const id = typeof raw?.id === 'string' ? raw.id : ''
    const qty = Number(raw?.quantity)
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) {
      throw new HttpError(400, `Quantities have to be between 1 and ${MAX_QTY}.`)
    }
    const hit = resolveCartId(id, products)
    const size = hit?.product.sizes?.find((s) => s.size === hit.size)
    if (!hit || !size || !hit.product.active) {
      throw new HttpError(409, 'Something in your cart is no longer available. Please remove it and try again.')
    }
    if (size.soldOut) throw new HttpError(409, `${hit.product.name} (${size.size}) just sold out. Please remove it and try again.`)
    const unit = money(Number(size.price))
    if (!(unit > 0)) throw new HttpError(409, `${hit.product.name} isn’t available to buy right now.`)

    const key = `${hit.product.handle}|${size.size}`
    const prev = merged.get(key)
    const quantity = (prev?.quantity ?? 0) + qty
    if (quantity > MAX_QTY) throw new HttpError(400, `Quantities have to be between 1 and ${MAX_QTY}.`)
    merged.set(key, {
      handle: hit.product.handle,
      name: hit.product.name,
      size: size.size,
      unitPrice: unit,
      quantity,
      lineTotal: money(unit * quantity),
      image: hit.product.image,
    })
  }
  const lines = [...merged.values()]
  return { lines, subtotal: money(lines.reduce((t, l) => t + l.lineTotal, 0)) }
}

/** Check a code against a subtotal. Never changes anything. */
export async function checkCode(rawCode: unknown, subtotal: number): Promise<CodeCheck> {
  const code = String(rawCode ?? '').trim().toUpperCase()
  if (!/^[A-Z0-9_-]{2,32}$/.test(code)) return { valid: false, message: 'That code isn’t valid.' }
  const sb = db()
  const { data: d, error } = await sb
    .from('hb_discounts')
    .select('code, kind, value, active, max_uses, used_count, min_subtotal, affiliate_email')
    .eq('code', code)
    .maybeSingle()
  if (error) throw error
  if (!d || !d.active) return { valid: false, message: 'That code isn’t valid.' }
  if (d.max_uses !== null && d.used_count >= d.max_uses) return { valid: false, message: 'That code has already been used.' }
  if (d.affiliate_email) {
    const { data: aff } = await sb.from('hb_affiliates').select('status').eq('email', String(d.affiliate_email).toLowerCase()).maybeSingle()
    if (aff && aff.status !== 'active') return { valid: false, message: 'That code isn’t active right now.' }
  }
  return discountFor({ code, kind: d.kind, value: Number(d.value), min_subtotal: Number(d.min_subtotal) }, subtotal)
}

/** Pure discount math (tested in tests/security_test.ts). */
export function discountFor(
  d: { code: string; kind: string; value: number; min_subtotal: number },
  subtotal: number,
): CodeCheck {
  const min = Number(d.min_subtotal) || 0
  if (subtotal < min) return { valid: false, message: `That code works on orders of $${min.toFixed(2)} or more.` }
  const value = Math.max(0, Number(d.value) || 0)
  const kind = d.kind === 'amount' ? 'amount' : 'percent'
  const discount =
    kind === 'percent' ? money(Math.min(subtotal, (subtotal * Math.min(value, 100)) / 100)) : money(Math.min(subtotal, value))
  if (!(discount > 0)) return { valid: false, message: 'That code doesn’t take anything off this order.' }
  const label = kind === 'percent' ? `${value}% off` : `$${value.toFixed(2)} off`
  return { valid: true, code: d.code, discount, label, kind, value }
}
