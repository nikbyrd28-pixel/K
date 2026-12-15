import { NextResponse } from 'next/server'
import { readStore } from '@/lib/server/store'

/** The owner's saved product edits and shop settings, for the storefront. */
export async function GET() {
  const { products, settings } = await readStore()
  return NextResponse.json(
    { products, settings },
    { headers: { 'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=60' } },
  )
}
