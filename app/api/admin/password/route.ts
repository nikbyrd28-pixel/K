import { NextResponse } from 'next/server'
import { canChangeOnSite, checkPassword, isAdmin, newSessionCookie, passwordProblem, sameOrigin, setPassword } from '@/lib/server/admin-auth'
import { rateLimited, readJson } from '@/lib/server/notify'

/** Change the password while signed in. Needs the current one too. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: 'Not allowed.' }, { status: 403 })
  if (!(await isAdmin(req))) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 })
  if (!canChangeOnSite()) return NextResponse.json({ error: 'Password changes aren’t switched on yet. Ask Nik to connect storage.' }, { status: 503 })
  if (rateLimited(req, 'admin-password', 5, 15 * 60_000)) {
    return NextResponse.json({ error: 'Too many tries. Please wait 15 minutes.' }, { status: 429 })
  }
  const body = await readJson(req, 1_000)
  if (!(await checkPassword(body?.current))) return NextResponse.json({ error: 'Your current password isn’t right.' }, { status: 401 })
  const problem = passwordProblem(body?.next)
  if (problem) return NextResponse.json({ error: problem }, { status: 400 })
  try {
    await setPassword(body!.next as string)
  } catch (e) {
    console.error('password change failed', e)
    return NextResponse.json({ error: 'Couldn’t save your new password. Please try again.' }, { status: 502 })
  }
  // The old session is now invalid; hand back a fresh one.
  const res = NextResponse.json({ ok: true })
  res.cookies.set(await newSessionCookie())
  return res
}
