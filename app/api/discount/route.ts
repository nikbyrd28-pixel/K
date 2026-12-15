import { NextResponse } from 'next/server'
import { lookupCode } from '@/lib/server/pricing'
import { rateLimited, readJson } from '@/lib/server/notify'

/** Checks a discount code. Rate limited so codes can't be guessed. */
export async function POST(req: Request) {
  if (rateLimited(req, 'discount', 10, 10 * 60_000)) {
    return NextResponse.json({ error: 'Too many tries. Please wait a few minutes.' }, { status: 429 })
  }
  const body = await readJson(req, 2_000)
  const found = lookupCode(body?.code)
  if (!found) return NextResponse.json({ error: 'That code isn’t valid.' }, { status: 404 })
  return NextResponse.json({ code: found.code, percent: found.percent })
}
