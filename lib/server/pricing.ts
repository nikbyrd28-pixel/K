import 'server-only'
import { cartItemId } from '@/lib/cart'
import { effectiveCatalog } from '@/lib/server/store'

/**
 * Server-side pricing. Every price, the shipping charge, and availability come
 * from the owner's saved catalog (lib/server/store.ts) here, never from the
 * browser.
 */

export const FULFILLMENT = ['Ship to me', 'Local pickup', 'Local delivery', 'Pick up at an event'] as const
export type Fulfillment = (typeof FULFILLMENT)[number]

async function priceList() {
  const { items, settings } = await effectiveCatalog()
  const map = new Map<string, { name: string; cents: number }>()
  for (const item of items) {
    if (!item.active) continue
    for (const sz of item.sizes) {
      if (sz.soldOut || !(sz.price > 0)) continue
      map.set(cartItemId(item.handle, sz.size), { name: `${item.name} (${sz.size})`, cents: Math.round(sz.price * 100) })
    }
  }
  return { map, shippingCents: Math.round(settings.shippingFlat * 100) }
}

export type PricedLine = { name: string; quantity: number; cents: number }
export type PricedOrder = {
  lines: PricedLine[]
  method: Fulfillment
  shippingCents: number
  subtotalCents: number
  /** Applied code (uppercase) and its percent off the items, if any. */
  code: string | null
  percentOff: number
  discountCents: number
  totalCents: number
}

/**
 * Discount codes live in the Vercel environment variable DISCOUNT_CODES as
 * comma-separated CODE:PERCENT pairs, e.g. "WELCOME10:10,MAYA:10".
 * Percent applies to the items only, never to shipping.
 */
export function lookupCode(raw: unknown): { code: string; percent: number } | null {
  const code = typeof raw === 'string' ? raw.trim().toUpperCase().slice(0, 40) : ''
  if (!code) return null
  for (const pair of (process.env.DISCOUNT_CODES || '').split(',')) {
    const [c, p] = pair.split(':').map((x) => x.trim())
    const percent = Number(p)
    if (c && c.toUpperCase() === code && Number.isFinite(percent) && percent > 0 && percent <= 50) return { code, percent }
  }
  return null
}

export class PricingError extends Error {}

export async function priceOrder(rawItems: unknown, rawMethod: unknown, rawCode?: unknown): Promise<PricedOrder> {
  const { map: PRICE_LIST, shippingCents: flatShipping } = await priceList()
  const items = Array.isArray(rawItems) ? rawItems.slice(0, 50) : []
  const lines: PricedLine[] = []
  for (const raw of items) {
    const id = typeof (raw as { id?: unknown })?.id === 'string' ? (raw as { id: string }).id.slice(0, 200) : ''
    const quantity = Math.floor(Number((raw as { quantity?: unknown })?.quantity))
    const product = PRICE_LIST.get(id)
    if (!product || !Number.isFinite(quantity) || quantity < 1 || quantity > 20) {
      throw new PricingError('One of the items in your cart is no longer available. Please remove it and add it again.')
    }
    lines.push({ name: product.name, quantity, cents: product.cents })
  }
  if (lines.length === 0) throw new PricingError('Your cart is empty.')
  const method = (FULFILLMENT as readonly string[]).includes(rawMethod as string) ? (rawMethod as Fulfillment) : 'Ship to me'
  const subtotalCents = lines.reduce((s, l) => s + l.cents * l.quantity, 0)
  const shippingCents = method === 'Ship to me' ? flatShipping : 0
  const found = lookupCode(rawCode)
  const discountCents = found ? Math.round((subtotalCents * found.percent) / 100) : 0
  return {
    lines,
    method,
    shippingCents,
    subtotalCents,
    code: found?.code ?? null,
    percentOff: found?.percent ?? 0,
    discountCents,
    totalCents: subtotalCents - discountCents + shippingCents,
  }
}

export const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`
