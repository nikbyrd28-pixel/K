// Dashboard sign-in and sessions.
//
// The dashboard screens send { password, action, ... } on every call. To keep
// the screens unchanged, `password` carries either:
//   * the real password, only on the sign-in call, which returns a `session`
//     token; or
//   * that session token on every later call. The screens store the token in
//     place of the password, so the real password is never kept in the browser.
//
// Tokens are HMAC-signed with SESSION_SECRET, expire after SESSION_HOURS, and
// stop working the moment the login's password changes or it is deactivated
// (session_version is bumped).

import { HttpError, clientIp, secret, type Body } from './http.ts'
import { db, rateCount, recordEvent } from './db.ts'

export type Role =
  | 'owner'
  | 'manager'
  | 'helper'
  | 'editor'
  | 'script_writer'
  | 'video_editor'
  | 'distributor'
  | 'analyst'

export const ROLES: Role[] = [
  'owner',
  'manager',
  'helper',
  'editor',
  'script_writer',
  'video_editor',
  'distributor',
  'analyst',
]

export type AdminUser = { id: string; name: string; role: Role; email?: string }
export type AuthResult = { user: AdminUser; session?: string }

const ITERATIONS = 210_000
const MIN_PASSWORD = 10
const MAX_PASSWORD = 200
const SESSION_HOURS = 12
const TOKEN_PREFIX = 'hbs1.'

// Wrong-password limits. Per address, plus a high sitewide ceiling that bounds
// guessing even from many addresses without letting one person lock out the
// owner with a handful of tries.
const FAIL_LIMIT_PER_IP = 8
const FAIL_LIMIT_GLOBAL = 300
const FAIL_WINDOW_SECONDS = 15 * 60

const enc = new TextEncoder()
const b64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes))
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const b64url = (bytes: Uint8Array): string => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64url = (s: string): Uint8Array => unb64(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))

/** Constant-time comparison of two byte arrays. */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    key,
    256,
  )
  return new Uint8Array(bits)
}

/** Stored format: pbkdf2$<iterations>$<salt b64>$<hash b64> */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const hash = await pbkdf2(password, salt, ITERATIONS)
  return `pbkdf2$${ITERATIONS}$${b64(salt)}$${b64(hash)}`
}

export async function verifyPassword(password: string, stored: string): Promise<{ ok: boolean; rehash: boolean }> {
  const [scheme, iter, salt, hash] = String(stored).split('$')
  if (scheme !== 'pbkdf2' || !iter || !salt || !hash) return { ok: false, rehash: false }
  const iterations = Number(iter)
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 2_000_000) return { ok: false, rehash: false }
  const derived = await pbkdf2(password, unb64(salt), iterations)
  const ok = timingSafeEqual(derived, unb64(hash))
  return { ok, rehash: ok && iterations < ITERATIONS }
}

/** Compare two strings without leaking where they differ. */
async function safeStringEqual(a: string, b: string): Promise<boolean> {
  const [da, dbb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ])
  return timingSafeEqual(new Uint8Array(da), new Uint8Array(dbb))
}

export function checkPasswordRules(password: unknown): string {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
    throw new HttpError(400, `Use a password with at least ${MIN_PASSWORD} characters.`)
  }
  if (password.length > MAX_PASSWORD) throw new HttpError(400, 'That password is too long.')
  if (password.startsWith(TOKEN_PREFIX)) throw new HttpError(400, 'Pick a different password.')
  return password
}

// ---------------------------------------------------------------- sessions

async function hmacKey(): Promise<CryptoKey> {
  const s = secret('SESSION_SECRET')
  if (s.length < 32) {
    console.error('SESSION_SECRET must be at least 32 characters')
    throw new HttpError(500, 'The server is not configured yet.')
  }
  return crypto.subtle.importKey('raw', enc.encode(s), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
}

type SessionPayload = { sub: string; ver: number; exp: number }

export async function issueSession(id: string, version: number, now = Date.now()): Promise<string> {
  const payload: SessionPayload = { sub: id, ver: version, exp: Math.floor(now / 1000) + SESSION_HOURS * 3600 }
  const body = b64url(enc.encode(JSON.stringify(payload)))
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(), enc.encode(body)))
  return `${TOKEN_PREFIX}${body}.${b64url(sig)}`
}

/** Returns the payload of a valid, unexpired token, or null. */
export async function readSession(token: string, now = Date.now()): Promise<SessionPayload | null> {
  if (!token.startsWith(TOKEN_PREFIX) || token.length > 600) return null
  const [body, sig] = token.slice(TOKEN_PREFIX.length).split('.')
  if (!body || !sig) return null
  let given: Uint8Array
  try {
    given = unb64url(sig)
  } catch {
    return null
  }
  const expected = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(), enc.encode(body)))
  if (!timingSafeEqual(given, expected)) return null
  // Only the exact encoding we issued (base64 has spare bits in its last char).
  if (b64url(given) !== sig) return null
  try {
    const p = JSON.parse(new TextDecoder().decode(unb64url(body))) as SessionPayload
    if (typeof p.sub !== 'string' || !Number.isInteger(p.ver) || !Number.isInteger(p.exp)) return null
    if (p.exp * 1000 <= now) return null
    return p
  } catch {
    return null
  }
}

// ------------------------------------------------------------ sign-in

/**
 * Identify the person behind body.password (a session token or, on sign-in,
 * the real password). Throws 401 when wrong, 429 after too many wrong tries.
 * Returns a fresh `session` only when a real password was used.
 *
 * First run: when hb_admins is empty, the BOOTSTRAP_OWNER_PASSWORD secret
 * creates the first Owner login. After that row exists the secret is ignored.
 */
export async function authenticate(req: Request, body: Body): Promise<AuthResult> {
  const sb = db()
  const given = typeof body.password === 'string' ? body.password : ''

  if (given.startsWith(TOKEN_PREFIX)) {
    const p = await readSession(given)
    if (p) {
      const { data: a, error } = await sb
        .from('hb_admins')
        .select('id, name, role, email, active, session_version')
        .eq('id', p.sub)
        .maybeSingle()
      if (error) throw error
      if (a && a.active && a.session_version === p.ver) {
        return { user: { id: a.id, name: a.name, role: a.role as Role, email: a.email ?? undefined } }
      }
    }
    throw new HttpError(401, 'Your sign-in has expired. Please sign in again.')
  }

  const ip = clientIp(req)
  const [ipFails, allFails] = await Promise.all([
    rateCount('login_fail', ip, FAIL_WINDOW_SECONDS),
    rateCount('login_fail', '*', FAIL_WINDOW_SECONDS),
  ])
  if (ipFails >= FAIL_LIMIT_PER_IP || allFails >= FAIL_LIMIT_GLOBAL) {
    throw new HttpError(429, 'Too many wrong passwords. Wait about 15 minutes and try again.')
  }

  const fail = async (): Promise<never> => {
    await Promise.all([recordEvent('login_fail', ip), recordEvent('login_fail', '*')])
    throw new HttpError(401, 'That password isn’t right.')
  }

  if (!given || given.length > MAX_PASSWORD) return fail()

  const { data: admins, error } = await sb
    .from('hb_admins')
    .select('id, name, role, email, active, password_hash, session_version')
  if (error) throw error

  // Very first sign-in on a fresh project.
  if (!admins || admins.length === 0) {
    const seed = Deno.env.get('BOOTSTRAP_OWNER_PASSWORD') ?? ''
    if (seed.length >= MIN_PASSWORD && (await safeStringEqual(given, seed))) {
      const { data: created, error: insErr } = await sb
        .from('hb_admins')
        .insert({ name: 'Owner', role: 'owner', password_hash: await hashPassword(given) })
        .select('id, name, role, email, session_version')
        .single()
      if (insErr) throw insErr
      return {
        user: { id: created.id, name: created.name, role: 'owner' },
        session: await issueSession(created.id, created.session_version),
      }
    }
    return fail()
  }

  // Check every active login so timing does not reveal which one matched.
  const checks = await Promise.all(
    admins.filter((a) => a.active).map(async (a) => ({ a, r: await verifyPassword(given, a.password_hash) })),
  )
  const matches = checks.filter((c) => c.r.ok)
  if (matches.length !== 1) return fail()

  const { a: who, r } = matches[0]
  const patch: Record<string, unknown> = { last_login_at: new Date().toISOString() }
  if (r.rehash) patch.password_hash = await hashPassword(given)
  await sb.from('hb_admins').update(patch).eq('id', who.id)
  return {
    user: { id: who.id, name: who.name, role: who.role as Role, email: who.email ?? undefined },
    session: await issueSession(who.id, who.session_version),
  }
}

/** Throw 403 unless the person's role is in the list. */
export function requireRole(user: AdminUser, allowed: Role[]): void {
  if (!allowed.includes(user.role)) {
    throw new HttpError(403, 'Your login doesn’t have access to that.')
  }
}

/** True when another active login already uses this password. */
export async function passwordInUse(password: string, exceptId?: string): Promise<boolean> {
  const { data, error } = await db().from('hb_admins').select('id, password_hash, active')
  if (error) throw error
  const checks = await Promise.all(
    (data ?? [])
      .filter((a) => a.active && a.id !== exceptId)
      .map(async (a) => (await verifyPassword(password, a.password_hash)).ok),
  )
  return checks.some(Boolean)
}
