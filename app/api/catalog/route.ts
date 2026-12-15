import { NextResponse } from 'next/server'
import { readStore, StoreUnavailable } from '@/lib/server/store'

/** The owner's saved product edits and shop settings, for the storefront. */
export async function GET() {
  let store
  try {
    store = await readStore()
  } catch (e) {
    if (e instanceof StoreUnavailable) return NextResponse.json({ error: 'unavailable' }, { status: 503 })
    throw e
  }
  const { products, settings } = store
  return NextResponse.json(
    { products, settings },
    { headers: { 'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=60' } },
  )
}
