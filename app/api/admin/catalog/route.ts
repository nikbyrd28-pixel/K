import { NextResponse } from 'next/server'
import { mergeCatalog } from '@/lib/catalog'
import { isAdmin, sameOrigin } from '@/lib/server/admin-auth'
import { readJson } from '@/lib/server/notify'
import { readStore, sanitizeStore, storageConfigured, StoreConflict, StoreUnavailable, writeStore } from '@/lib/server/store'

const noStore = { 'Cache-Control': 'no-store' }

/** Everything the editor shows: every product (hidden ones too) and settings. */
export async function GET(req: Request) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: 'Please sign in.' }, { status: 401, headers: noStore })
  let store
  try {
    store = await readStore({ fresh: true })
  } catch (e) {
    if (e instanceof StoreUnavailable) {
      return NextResponse.json({ error: 'Couldn’t load your saved products right now. Please try again in a minute.' }, { status: 503, headers: noStore })
    }
    throw e
  }
  const products = mergeCatalog(store.products).map((p) => ({
    handle: p.handle,
    name: p.name,
    description: p.description,
    image: p.image,
    image2: p.image2 || '',
    sizes: p.sizes,
    sort: p.sort,
    active: p.active,
    shipping_timeframe: p.shipping_timeframe || '',
  }))
  return NextResponse.json(
    { products, settings: store.settings, updatedAt: store.updatedAt ?? null, version: store.etag, storageReady: storageConfigured() },
    { headers: noStore },
  )
}

/** Save the whole catalog and settings. */
export async function PUT(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: 'Not allowed.' }, { status: 403 })
  if (!(await isAdmin(req))) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 })
  if (!storageConfigured()) return NextResponse.json({ error: 'Saving isn’t set up yet. Ask Nik to connect storage.' }, { status: 503 })
  const body = await readJson(req, 500_000)
  if (!body) return NextResponse.json({ error: 'Nothing to save.' }, { status: 400 })
  const clean = sanitizeStore({ ...body, updatedAt: new Date().toISOString(), updatedBy: 'owner' })
  if (clean.products.length === 0) return NextResponse.json({ error: 'At least one product is needed.' }, { status: 400 })
  try {
    const version = typeof body.version === 'string' && body.version ? body.version : null
    const saved = await writeStore(clean, version)
    return NextResponse.json({ ok: true, updatedAt: saved.updatedAt, version: saved.etag })
  } catch (e) {
    if (e instanceof StoreConflict) {
      return NextResponse.json(
        { error: 'These products were changed somewhere else (another tab or phone). Reload to see the latest, then make your change again.' },
        { status: 409 },
      )
    }
    console.error('save failed', e)
    return NextResponse.json({ error: 'Couldn’t save. Please try again.' }, { status: 502 })
  }
}
