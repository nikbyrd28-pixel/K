import 'server-only'
import { BlobPreconditionFailedError, get, put } from '@vercel/blob'
import { mergeCatalog, type CatalogSize, type EffectiveItem, type ProductRow } from '@/lib/catalog'

/**
 * The owner's saved edits (products and shop settings), kept as one JSON file
 * in Vercel Blob storage. Layered over the built-in list in lib/catalog.ts, so
 * the shop always has products even before any edits or if storage is down.
 *
 * Needs BLOB_READ_WRITE_TOKEN, which Vercel adds automatically when a Blob
 * store is connected to the project.
 */

export type ShopSettings = {
  /** Flat shipping charge in dollars for "Ship to me" orders. */
  shippingFlat: number
  /** Short note shown at checkout, e.g. "Ships in 2-3 business days". */
  shippingNote: string
}

export type ShopStore = { products: ProductRow[]; settings: ShopSettings; updatedAt?: string; updatedBy?: string }

/** Storage couldn't be read. Callers must not treat this as "nothing saved". */
export class StoreUnavailable extends Error {}

export const DEFAULT_SETTINGS: ShopSettings = { shippingFlat: 12, shippingNote: 'Ships in 2-3 business days.' }
const PATH = 'shop/store.json'

export const storageConfigured = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN)

let cache: { at: number; data: ShopStore; etag: string | null } | null = null
const CACHE_MS = 10_000

/**
 * Read the saved edits. "Nothing saved yet" returns an empty store; any other
 * failure throws StoreUnavailable (after trying the last good copy), so a
 * storage hiccup can never look like an empty catalog: that would revive
 * hidden products and let a save wipe out the owner's edits.
 */
export async function readStore(opts: { fresh?: boolean } = {}): Promise<ShopStore & { etag: string | null }> {
  const empty = { products: [], settings: DEFAULT_SETTINGS, etag: null }
  if (!storageConfigured()) return empty
  if (!opts.fresh && cache && Date.now() - cache.at < CACHE_MS) return { ...cache.data, etag: cache.etag }
  try {
    const res = await get(PATH, { access: 'public', useCache: false })
    if (!res) {
      cache = { at: Date.now(), data: empty, etag: null }
      return empty
    }
    if (res.statusCode !== 200) throw new Error(`blob status ${res.statusCode}`)
    const parsed = sanitizeStore(JSON.parse(await new Response(res.stream).text()))
    const etag = res.blob.etag || res.headers.get('etag')
    cache = { at: Date.now(), data: parsed, etag }
    return { ...parsed, etag }
  } catch (e) {
    console.error('readStore failed', e)
    if (!opts.fresh && cache) return { ...cache.data, etag: cache.etag }
    throw new StoreUnavailable('storage unavailable')
  }
}

/** Someone else saved since this editor loaded. */
export class StoreConflict extends Error {}

export async function writeStore(data: ShopStore, expectedEtag: string | null) {
  const clean = sanitizeStore(data)
  try {
    const blob = await put(PATH, JSON.stringify(clean), {
      access: 'public',
      addRandomSuffix: false,
      // First save creates the file; later saves must match the version the
      // editor loaded, so two open tabs can't silently undo each other.
      ...(expectedEtag ? { ifMatch: expectedEtag } : { allowOverwrite: false }),
      contentType: 'application/json',
      cacheControlMaxAge: 60,
    })
    const etag = blob.etag ?? null
    cache = { at: Date.now(), data: clean, etag }
    return { ...clean, etag }
  } catch (e) {
    if (e instanceof BlobPreconditionFailedError || /already exists/i.test(String((e as Error)?.message))) {
      throw new StoreConflict('changed elsewhere')
    }
    throw e
  }
}

/** Every product as the shop shows it: built-in list + saved edits. */
export async function effectiveCatalog(): Promise<{ items: EffectiveItem[]; settings: ShopSettings }> {
  const store = await readStore()
  return { items: mergeCatalog(store.products), settings: store.settings }
}

// ---- Validation: never trust what's saved or sent ----------------------------

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const num = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n * 100) / 100)) : fallback
}
const safeImage = (v: unknown) => {
  const s = str(v, 500)
  if (s.startsWith('/products/') && !s.includes('..')) return s
  try {
    const u = new URL(s)
    if (u.protocol === 'https:' && u.hostname.endsWith('.public.blob.vercel-storage.com')) return u.toString()
  } catch {}
  return ''
}

function sanitizeSize(raw: unknown): CatalogSize | null {
  const r = (raw || {}) as Record<string, unknown>
  const size = str(r.size, 40)
  if (!size) return null
  const out: CatalogSize = { size, price: num(r.price, 0, 1000, 0) }
  if (r.soldOut === true) out.soldOut = true
  const badge = str(r.badge, 30)
  if (badge) out.badge = badge
  return out
}

export function sanitizeProduct(raw: unknown, index = 0): ProductRow | null {
  const r = (raw || {}) as Record<string, unknown>
  const handle = str(r.handle, 80).toLowerCase()
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(handle)) return null
  const name = str(r.name, 120)
  if (!name) return null
  const sizes = (Array.isArray(r.sizes) ? r.sizes.slice(0, 10) : []).map(sanitizeSize).filter(Boolean) as CatalogSize[]
  // Two sizes with the same label would collide in the cart.
  const seen = new Set<string>()
  const uniqueSizes = sizes.filter((s) => (seen.has(s.size) ? false : (seen.add(s.size), true)))
  return {
    handle,
    name,
    description: str(r.description, 2000),
    image: safeImage(r.image),
    image2: safeImage(r.image2) || undefined,
    sizes: uniqueSizes,
    sort: Math.round(num(r.sort, 0, 10_000, 100 + index)),
    active: r.active !== false,
    shipping_timeframe: str(r.shipping_timeframe, 60) || undefined,
  }
}

export function sanitizeStore(raw: unknown): ShopStore {
  const r = (raw || {}) as Record<string, unknown>
  const products: ProductRow[] = []
  const handles = new Set<string>()
  for (const [i, p] of (Array.isArray(r.products) ? r.products.slice(0, 200) : []).entries()) {
    const clean = sanitizeProduct(p, i)
    if (clean && !handles.has(clean.handle)) {
      handles.add(clean.handle)
      products.push(clean)
    }
  }
  const s = (r.settings || {}) as Record<string, unknown>
  return {
    products,
    settings: {
      shippingFlat: num(s.shippingFlat, 0, 100, DEFAULT_SETTINGS.shippingFlat),
      shippingNote: str(s.shippingNote, 120) || DEFAULT_SETTINGS.shippingNote,
    },
    updatedAt: str(r.updatedAt, 40) || undefined,
    updatedBy: str(r.updatedBy, 60) || undefined,
  }
}
