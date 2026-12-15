import 'server-only'
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Owner sign-in for /admin.
 *
 *   ADMIN_PASSWORD   the owner's password (Vercel env, 10+ characters)
 *
 * Signing in sets an httpOnly, SameSite=Strict cookie holding an expiry time
 * signed with a key derived from the password, so changing the password signs
 * everyone out. Nothing secret is ever sent to the browser.
 */

export const COOKIE = 'hb_admin'
const SESSION_MS = 12 * 60 * 60 * 1000

const password = () => {
  const p = process.env.ADMIN_PASSWORD || ''
  return p.length >= 10 ? p : ''
}
export const adminConfigured = () => Boolean(password())

const key = () => createHash('sha256').update(`hb-admin-session:${password()}`).digest()
const sign = (exp: string) => createHmac('sha256', key()).update(exp).digest('base64url')

const sameBytes = (a: string, b: string) => {
  const ha = createHash('sha256').update(a).digest()
  const hb = createHash('sha256').update(b).digest()
  return timingSafeEqual(ha, hb)
}

export function checkPassword(attempt: unknown) {
  const p = password()
  return Boolean(p) && typeof attempt === 'string' && attempt.length <= 200 && sameBytes(attempt, p)
}

export function newSessionCookie() {
  const exp = String(Date.now() + SESSION_MS)
  return {
    name: COOKIE,
    value: `${exp}.${sign(exp)}`,
    httpOnly: true,
    secure: true,
    sameSite: 'strict' as const,
    path: '/',
    maxAge: SESSION_MS / 1000,
  }
}

export function isAdmin(req: Request) {
  if (!adminConfigured()) return false
  const cookie = (req.headers.get('cookie') || '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
  const value = cookie ? decodeURIComponent(cookie.slice(COOKIE.length + 1)) : ''
  const [exp, sig] = value.split('.')
  if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < Date.now()) return false
  return sameBytes(sig, sign(exp))
}

/**
 * Changes must come from this site's own pages. SameSite=Strict already
 * blocks cross-site cookies; this also rejects requests from other origins.
 */
export function sameOrigin(req: Request) {
  const origin = req.headers.get('origin')
  if (!origin) return false
  try {
    return new URL(origin).host === new URL(req.url).host || new URL(origin).host === req.headers.get('host')
  } catch {
    return false
  }
}
