import { NextResponse } from 'next/server'
import { adminConfigured, checkPassword, isAdmin, newSessionCookie, sameOrigin } from '@/lib/server/admin-auth'
import { rateLimited, readJson } from '@/lib/server/notify'

/** Is the owner signed in? */
export async function GET(req: Request) {
  return NextResponse.json({ signedIn: isAdmin(req), configured: adminConfigured() })
}

/** Sign in with the owner password. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: 'Not allowed.' }, { status: 403 })
  if (!adminConfigured()) return NextResponse.json({ error: 'Sign-in isn’t set up yet. Ask Nik to add the password.' }, { status: 503 })
  if (rateLimited(req, 'admin-login', 5, 15 * 60_000)) {
    return NextResponse.json({ error: 'Too many tries. Please wait 15 minutes.' }, { status: 429 })
  }
  const body = await readJson(req, 1_000)
  if (!checkPassword(body?.password)) return NextResponse.json({ error: 'That password isn’t right.' }, { status: 401 })
  const res = NextResponse.json({ ok: true })
  res.cookies.set(newSessionCookie())
  return res
}
