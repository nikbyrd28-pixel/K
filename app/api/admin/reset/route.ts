import { NextResponse } from 'next/server'
import { checkResetToken, newSessionCookie, passwordProblem, sameOrigin, setPassword } from '@/lib/server/admin-auth'
import { rateLimited, readJson } from '@/lib/server/notify'

/** Set a new password from an emailed reset link, then sign in. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: 'Not allowed.' }, { status: 403 })
  if (rateLimited(req, 'admin-reset', 10, 15 * 60_000)) {
    return NextResponse.json({ error: 'Too many tries. Please wait 15 minutes.' }, { status: 429 })
  }
  const body = await readJson(req, 1_000)
  if (!(await checkResetToken(body?.token))) {
    return NextResponse.json({ error: 'This link has expired or was already used. Ask for a new one from the sign-in page.' }, { status: 400 })
  }
  const problem = passwordProblem(body?.next)
  if (problem) return NextResponse.json({ error: problem }, { status: 400 })
  try {
    await setPassword(body!.next as string)
  } catch (e) {
    console.error('password reset failed', e)
    return NextResponse.json({ error: 'Couldn’t save your new password. Please try again.' }, { status: 502 })
  }
  const res = NextResponse.json({ ok: true })
  res.cookies.set(await newSessionCookie())
  return res
}
