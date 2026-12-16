import { NextResponse } from 'next/server'
import { adminConfigured, authTemporarilyDown, canChangeOnSite, checkPassword, isAdmin, newSessionCookie, sameOrigin } from '@/lib/server/admin-auth'
import { emailConfigured, rateLimited, readJson } from '@/lib/server/notify'

/** Is the owner signed in, and which password tools are switched on? */
export async function GET(req: Request) {
  const [signedIn, configured] = await Promise.all([isAdmin(req), adminConfigured()])
  return NextResponse.json(
    { signedIn, configured, canChange: canChangeOnSite(), canReset: canChangeOnSite() && emailConfigured() },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

/** Sign in with the owner password. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: 'Not allowed.' }, { status: 403 })
  if (!(await adminConfigured())) {
    const error = authTemporarilyDown()
      ? 'Sign-in is having a hiccup. Please try again in a minute.'
      : 'Sign-in isn’t set up yet. Ask Nik to add the password.'
    return NextResponse.json({ error }, { status: 503 })
  }
  if (rateLimited(req, 'admin-login', 5, 15 * 60_000)) {
    return NextResponse.json({ error: 'Too many tries. Please wait 15 minutes.' }, { status: 429 })
  }
  const body = await readJson(req, 1_000)
  if (!(await checkPassword(body?.password))) return NextResponse.json({ error: 'That password isn’t right.' }, { status: 401 })
  const res = NextResponse.json({ ok: true })
  res.cookies.set(await newSessionCookie())
  return res
}
